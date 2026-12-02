-- Sign ESPN's numbers for OUR home team, not ESPN's.
--
-- all_games.line and all_games.fpi_margin are "home team's number", but the
-- Home/Away names on the row come from CFBD (dynamic-worker) while the numbers
-- come from ESPN (sync_espn_lines, sync_espn_fpi), and nothing checked the two
-- agreed on who was home. At a neutral site they need not.
--
-- 2026 Big Ten title game, UCLA vs Indiana at Lucas Oil (event 401869534): CFBD
-- had UCLA @ Indiana, ESPN had Indiana @ UCLA until ~16:25 CT Tue Dec 1. ESPN's
-- spread +13.5 (home UCLA the dog) and FPI -13.7 (home UCLA) were stored as
-- Indiana's numbers, so the card showed UCLA -13.5, FPI "UCLA by 13.7", and the
-- pick model ran on the wrong favourite. The line locked at 11:00 that Tuesday,
-- so when ESPN swapped home/away five hours later the sync could not correct it.
--
-- Now: the line sync works out which ESPN competitor is our Home team and signs
-- the spread for that team. Matched by name (location / displayName /
-- shortDisplayName / abbreviation, case and punctuation ignored), which matched
-- every CFBD name on a 52-side sample of the 2026 season. If the names match
-- neither ESPN team the old behaviour stands (ESPN's home sign).
--
-- The predictor endpoint carries team ids, not names, so the line sync also
-- remembers the ESPN team id of our Home team (home_espn_id) and the FPI sync
-- reads whichever predictor side has that id. A team's id does not change when
-- ESPN swaps home/away, so this stays right across a swap.
--
-- Test: tools/espn-orientation/run.sh (real ESPN payloads for this game).

alter table public.all_games
  add column if not exists home_espn_id integer;

comment on column public.all_games.home_espn_id is
  'ESPN team id of this row''s Home team (Home comes from CFBD). Set by sync_espn_lines; '
  'sync_espn_fpi reads the predictor side with this id.';

-- Does one of our (CFBD) team names refer to this ESPN competitor's team?
create or replace function public.espn_team_is(our_name text, team jsonb)
returns boolean
language sql
immutable
as $$
  select coalesce(bool_or(
           lower(regexp_replace(coalesce(our_name, ''), '[^[:alnum:]]', '', 'g')) <> ''
           and lower(regexp_replace(coalesce(our_name, ''), '[^[:alnum:]]', '', 'g'))
             = lower(regexp_replace(coalesce(team->>f, ''), '[^[:alnum:]]', '', 'g'))), false)
    from unnest(array['location', 'displayName', 'shortDisplayName', 'abbreviation']) f;
$$;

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
              -- Otherwise only while the week is still open.
              or now_ct < public.line_lock_at((g."Start (CT)")::timestamp)
         );

      if found then n_updated := n_updated + 1; end if;
    end loop;
  end loop;

  return query select n_checked, n_updated;
end;
$$;

revoke all on function public.sync_espn_lines(int, int) from public, anon, authenticated;

create or replace function public.sync_espn_fpi()
returns table(checked int, updated int)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  g record;
  body jsonb;
  side text;
  margin numeric;
  winprob numeric;
  now_ct timestamp := (now() at time zone 'America/Chicago');
  n_checked int := 0;
  n_updated int := 0;
begin
  for g in
    select "GameId", "Start (CT)", home_espn_id
      from public.all_games
     where (coalesce(picked, false) or coalesce(tiebreaker, false))
       and "Start (CT)" is not null
       -- Only games still ahead of us, and only while the week is open. Once the
       -- line locks the projection locks with it: that frozen value is the
       -- pre-game number, and re-fetching afterwards would overwrite it with a
       -- post-game one that quietly knows the result.
       and ("Start (CT)")::timestamp > now_ct
       and (
            fpi_margin is null
            or now_ct < public.line_lock_at(("Start (CT)")::timestamp)
       )
     order by "Start (CT)"
     limit 60                       -- a week's slate is a handful; this is a guard
  loop
    n_checked := n_checked + 1;

    begin
      select content::jsonb into body
        from extensions.http_get(
          'https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/'
          || g."GameId" || '/competitions/' || g."GameId" || '/predictor');
    exception when others then
      continue;                      -- one bad game must not abandon the run
    end;

    if body is null or body->'homeTeam' is null then continue; end if;

    -- Read the side that is OUR home team (see home_espn_id); ESPN's home otherwise.
    side := 'homeTeam';
    if g.home_espn_id is not null
       and substring(body #>> '{awayTeam,team,$ref}' from '/teams/([0-9]+)') = g.home_espn_id::text then
      side := 'awayTeam';
    end if;

    begin
      select (s->>'value')::numeric into margin
        from jsonb_array_elements(body->side->'statistics') s
       where s->>'name' = 'teamPredPtDiff'
       limit 1;

      select (s->>'value')::numeric into winprob
        from jsonb_array_elements(body->side->'statistics') s
       where s->>'name' = 'gameProjection'
       limit 1;
    exception when others then
      continue;
    end;

    if margin is null then continue; end if;

    update public.all_games
       set fpi_margin     = margin,
           fpi_win_prob   = winprob,
           fpi_updated_at = now()
     where "GameId" = g."GameId"
       and (fpi_margin is distinct from margin or fpi_win_prob is distinct from winprob);

    if found then n_updated := n_updated + 1; end if;
  end loop;

  checked := n_checked;
  updated := n_updated;
  return next;
end;
$$;

revoke all on function public.sync_espn_fpi() from public, anon, authenticated;

-- Repair the one game this hit (checked every 2026 week-14 game and every
-- game in market.sqlite since Nov 19 against ESPN: no other home/away swap).
-- Same locked number, Indiana's sign: Indiana -13.5. FPI from ESPN's predictor
-- for Indiana (team 84). Guarded on the bad values so a rerun is a no-op.
-- Picks are not touched.
update public.all_games
   set line = -13.5, line_open = -13.5,
       fpi_margin = 13.732, fpi_win_prob = 83.36, fpi_updated_at = now(),
       home_espn_id = 84
 where "GameId" = 401869534
   and "Home" = 'Indiana' and "Away" = 'UCLA'
   and line = 13.5 and fpi_margin = -13.732;
