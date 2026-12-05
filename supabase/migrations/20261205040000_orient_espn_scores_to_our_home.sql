-- Neutral-site scores: match ESPN's competitors to our Home/Away by TEAM, not by ESPN's home/away slot
-- (audit 2026-12-04, item 4; Charlie: "4 fix").
--
-- all_games.Home/Away come from CFBD; apply_espn_scoreboard() (sync_espn_scores every minute + the
-- live-scores edge function every 10 s) wrote ESPN's home score into HomePts. At a neutral site ESPN can list
-- the sides the other way round: UCLA/Indiana (Big Ten title game) was flipped on ESPN until Tue 12-01 16:25.
-- Had it stayed flipped through the final, HomePts/AwayPts would have swapped and set_winner_on_final()
-- would have graded the game for the wrong side, permanently (a set winner is never regraded). Bowls and
-- the CFP are all neutral sites. The line sync was already re-oriented (20261202190000); scores were not.
--
-- Now the scoreboard parser decides orientation per game: our home_espn_id (stable across an ESPN swap)
-- first; with no usable id, the same name test sync_espn_lines uses (and it saves the id it finds to
-- home_espn_id); else ESPN's slots as before. A flipped game gets its points and its possession swapped.
-- Nothing else changes. Every 2026 week-14 picked/tiebreaker game already has home_espn_id.
--
-- Test: tools/espn-orientation/scores.sh (swapped + agreeing neutral-site fixtures, final and in progress).
-- Non-destructive: CREATE OR REPLACE of apply_espn_scoreboard(jsonb), same signature; grants unchanged.

create or replace function public.apply_espn_scoreboard(body jsonb)
returns table(checked int, updated int)
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  ev jsonb;
  comp jsonb;
  side jsonb;
  gid bigint;
  st text;
  sname text;
  mapped text;
  per int;
  clk text;
  home_pts bigint;
  away_pts bigint;
  home_id text;
  away_id text;
  espn_home_team jsonb;
  espn_away_team jsonb;
  ours record;
  flip boolean;
  swap_pts bigint;
  poss_id text;
  poss text;
  redzone boolean;
  net_logo text;
  net_name text;
  espn_link text;
  n_checked int := 0;
  n_updated int := 0;
begin
  if body is null then
    return query select 0, 0;
    return;
  end if;

  for ev in select * from jsonb_array_elements(coalesce(body->'events', '[]'::jsonb))
  loop
    begin
      gid := (ev->>'id')::bigint;
    exception when others then continue;
    end;

    comp := ev #> '{competitions,0}';
    if comp is null then continue; end if;

    st := lower(coalesce(ev #>> '{status,type,state}', ''));
    sname := nullif(upper(coalesce(ev #>> '{status,type,name}', '')), '');
    mapped := case
                when sname = 'STATUS_POSTPONED' then 'postponed'
                when sname in ('STATUS_CANCELED', 'STATUS_CANCELLED') then 'canceled'
                when st = 'in'   then 'in_progress'
                when st = 'post' then 'final'
                when st = 'pre'  then 'scheduled'
                else null
              end;
    if mapped is null then continue; end if;

    per := nullif(ev #>> '{status,period}', '')::int;
    clk := public.espn_clean_clock(ev #>> '{status,displayClock}');

    home_pts := null; away_pts := null; home_id := null; away_id := null;
    espn_home_team := null; espn_away_team := null;
    for side in select * from jsonb_array_elements(coalesce(comp->'competitors', '[]'::jsonb))
    loop
      begin
        if side->>'homeAway' = 'home' then
          home_id := coalesce(side->>'id', side #>> '{team,id}');
          espn_home_team := side->'team';
          home_pts := (side->>'score')::bigint;
        elsif side->>'homeAway' = 'away' then
          away_id := coalesce(side->>'id', side #>> '{team,id}');
          espn_away_team := side->'team';
          away_pts := (side->>'score')::bigint;
        end if;
      exception when others then null;
      end;
    end loop;

    -- Is ESPN's home team OUR away team? Home/Away on our row come from CFBD;
    -- at a neutral site (title games, bowls, CFP) ESPN can list the sides the
    -- other way round, and its HomePts would then land on our Away team and
    -- grade the game backwards. Decide by team, never by ESPN's slot:
    --   1. home_espn_id (our Home team's ESPN id, set by sync_espn_lines) -
    --      a team's id doesn't change when ESPN swaps home/away;
    --   2. no usable id, and the payload carries team names (sync_espn_scores'
    --      full scoreboard; the live-scores edge function sends ids only): the
    --      name test sync_espn_lines uses. The id it finds is saved to
    --      home_espn_id, so the 10-second edge passes orient the same way and
    --      the two feeds can't fight over the score;
    --   3. otherwise ESPN's slots, as before.
    flip := false;
    select g."Home", g."Away", g.home_espn_id into ours from public.all_games g where g."GameId" = gid;
    if found then
      if ours.home_espn_id is not null
         and ours.home_espn_id::text in (coalesce(home_id, ''), coalesce(away_id, '')) then
        flip := ours.home_espn_id::text = away_id;
      elsif public.espn_team_is(ours."Home", espn_away_team)
            and public.espn_team_is(ours."Away", espn_home_team) then
        flip := true;
        update public.all_games set home_espn_id = away_id::int
         where "GameId" = gid and away_id ~ '^[0-9]+$' and home_espn_id is distinct from away_id::int;
      elsif public.espn_team_is(ours."Home", espn_home_team)
            and public.espn_team_is(ours."Away", espn_away_team) then
        update public.all_games set home_espn_id = home_id::int
         where "GameId" = gid and home_id ~ '^[0-9]+$' and home_espn_id is distinct from home_id::int;
      end if;
    end if;
    if flip then
      swap_pts := home_pts; home_pts := away_pts; away_pts := swap_pts;
    end if;

    -- A game that never happened has no score, whatever zeros ESPN prints.
    if mapped in ('postponed', 'canceled') then
      home_pts := null; away_pts := null;
    end if;

    espn_link := null;
    begin
      select l->>'href' into espn_link
        from jsonb_array_elements(coalesce(ev->'links', '[]'::jsonb)) l
       where exists (
               select 1 from jsonb_array_elements_text(coalesce(l->'rel', '[]'::jsonb)) r
                where r = 'summary')
         and nullif(l->>'href', '') is not null
       limit 1;
    exception when others then
      espn_link := null;
    end;
    if espn_link is null then
      espn_link := nullif(ev->>'link', '');
    end if;

    net_name := null;
    begin
      select coalesce(nullif(b #>> '{media,shortName}', ''),
                      nullif(b->>'shortName', '')) into net_name
        from jsonb_array_elements(
               coalesce(nullif(comp->'geoBroadcasts', '[]'::jsonb),
                        comp->'broadcasts')) b
       where coalesce(nullif(b #>> '{media,shortName}', ''),
                      nullif(b->>'shortName', '')) is not null
       order by case when b #>> '{type,shortName}' = 'TV' then 0 else 1 end,
                case when b #>> '{market,type}' = 'National' then 0 else 1 end
       limit 1;
    exception when others then
      net_name := null;
    end;

    net_logo := null;
    begin
      select b #>> '{media,logo}' into net_logo
        from jsonb_array_elements(coalesce(comp->'geoBroadcasts', '[]'::jsonb)) b
       where nullif(b #>> '{media,logo}', '') is not null
       order by case when b #>> '{type,shortName}' = 'TV' then 0 else 1 end,
                case when b #>> '{market,type}' = 'National' then 0 else 1 end
       limit 1;
    exception when others then
      net_logo := null;
    end;

    poss := null;
    redzone := null;
    if mapped = 'in_progress' then
      begin
        poss_id := coalesce(comp #>> '{situation,lastPlay,end,team,id}',
                            comp #>> '{situation,lastPlay,team,id}');
        poss := case
                  when poss_id is null then null
                  when poss_id = home_id then case when flip then 'away' else 'home' end
                  when poss_id = away_id then case when flip then 'home' else 'away' end
                  else null
                end;
      exception when others then
        poss := null;
      end;
      begin
        redzone := coalesce((comp #>> '{situation,isRedZone}')::boolean, false);
      exception when others then
        redzone := null;
      end;
    end if;

    n_checked := n_checked + 1;

    update public.all_games g
       set "Status"          = mapped,
           status_name       = sname,
           "Period"          = coalesce(per, g."Period"),
           "Clock"           = coalesce(clk, g."Clock"),
           "HomePts"         = case when mapped in ('postponed', 'canceled') then null
                                    else coalesce(home_pts, g."HomePts") end,
           "AwayPts"         = case when mapped in ('postponed', 'canceled') then null
                                    else coalesce(away_pts, g."AwayPts") end,
           "Network"         = coalesce(net_name, g."Network"),
           espn_url          = coalesce(espn_link, g.espn_url),
           possession        = poss,
           is_red_zone       = redzone,
           network_logo      = coalesce(net_logo, g.network_logo),
           "SourceUpdatedAt" = clock_timestamp()
     where g."GameId" = gid
       and (g."Status"       is distinct from mapped
         or g.status_name    is distinct from sname
         or g."Period"       is distinct from coalesce(per, g."Period")
         or g."Clock"        is distinct from coalesce(clk, g."Clock")
         or g."HomePts"      is distinct from (case when mapped in ('postponed', 'canceled') then null
                                                    else coalesce(home_pts, g."HomePts") end)
         or g."AwayPts"      is distinct from (case when mapped in ('postponed', 'canceled') then null
                                                    else coalesce(away_pts, g."AwayPts") end)
         or g."Network"      is distinct from coalesce(net_name, g."Network")
         or g.espn_url       is distinct from coalesce(espn_link, g.espn_url)
         or g.possession     is distinct from poss
         or g.is_red_zone    is distinct from redzone
         or g.network_logo   is distinct from coalesce(net_logo, g.network_logo));

    if found then n_updated := n_updated + 1; end if;
  end loop;

  return query select n_checked, n_updated;
end;
$function$;
