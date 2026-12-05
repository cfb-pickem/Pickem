-- Pick reveal gate, checked on PRODUCTION as real members' sessions and as anon.
-- The DO block ALWAYS raises at the end with the results, so the whole
-- transaction aborts and nothing here can persist.
--   cd ~/cfb-pickem && SUPABASE_ACCESS_TOKEN=... \
--     supabase db query --remote --workdir . --yes -f tools/reveal-gate/prod_check.sql
-- The "error" it prints IS the report. cfb_season and week are generated from
-- the kickoff, so synthetic games 999000101-104 land in the CURRENT week. To get
-- a "locked but not yet revealed" week while real games have already kicked,
-- the transaction also un-flags this week's real pool games and pushes any
-- reveal_overrides row for it into the future. All of it is rolled back.
begin;
do $$
declare
  ua uuid; ta bigint; ub uuid; tb bigint; uc uuid;
  n int; j jsonb; res text[] := '{}';
  now_ct timestamp := now() at time zone 'America/Chicago';
begin
  select user_id, team_id into ua, ta from teams
   where active and not coalesce(commissioner,false) and not is_exhibition and user_id is not null order by team_id limit 1;
  select user_id, team_id into ub, tb from teams
   where active and not coalesce(commissioner,false) and not is_exhibition and user_id is not null and team_id <> ta order by team_id limit 1;
  select user_id into uc from teams where commissioner is true and user_id is not null order by team_id limit 1;

  insert into all_games ("GameId","Start (CT)","Away","Home","Status",picked,tiebreaker) values
    (999000101, now_ct - interval '1 hour',  'Nebraska','Iowa','scheduled',        false, true ),  -- tb kicked: week locked
    (999000102, now_ct + interval '2 hours', 'Michigan','Ohio State','scheduled',  true,  false),  -- first pool game
    (999000103, now_ct + interval '26 hours','USC','UCLA','scheduled',             false, true ),  -- tb later
    (999000104, now_ct + interval '6 days',  'Texas','Texas A&M','scheduled',      true,  false);  -- open week
  -- this week's real pool games and override out of the way (rolled back)
  update all_games x set picked = false
    from all_games f
   where f."GameId" = 999000102 and x.cfb_season = f.cfb_season and x.week = f.week
     and x.picked and x."GameId" < 999000000;
  update reveal_overrides r set reveal_at = now() + interval '30 days'
    from all_games f
   where f."GameId" = 999000102 and r.cfb_season = f.cfb_season and r.week = f.week;
  insert into picks (team_id, game_id, week, pick)
  select tb, "GameId", week, "Home" from all_games where "GameId" between 999000101 and 999000103;
  select count(distinct week) into n from all_games where "GameId" between 999000101 and 999000103;
  res := array_append(res, 'fixture G1-G3 share one week: ' || (n = 1));

  -- ===== anon =====
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
  select count(*) into n from picks where game_id = 999000102;
  res := array_append(res, 'anon reads B pool pick, locked but before first pool kickoff: ' || n || ' (want 0)');
  select count(*) into n from picks where game_id = 999000101;
  res := array_append(res, 'anon reads B started tiebreaker: ' || n || ' (want 1)');
  select count(*) into n from picks where game_id = 999000103;
  res := array_append(res, 'anon reads B tiebreaker before its kickoff: ' || n || ' (want 0)');
  execute 'reset role';

  -- ===== member A =====
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from picks where team_id = tb and game_id = 999000102;
  res := array_append(res, 'A reads B pool pick before reveal: ' || n || ' (want 0)');
  begin
    insert into picks (team_id, game_id, week, pick)
    select ta, 999000104, week, 'Texas' from all_games where "GameId" = 999000104;
    res := array_append(res, 'A saves own pick in open week: ok (want ok)');
  exception when others then res := array_append(res, 'A saves own pick in open week: REJECTED ' || sqlerrm || ' (want ok)'); end;
  update picks set pick = 'Texas A&M' where team_id = ta and game_id = 999000104;
  get diagnostics n = row_count;
  res := array_append(res, 'A edits own open-week pick: ' || n || ' (want 1)');
  select count(*) into n from picks where team_id = ta and game_id = 999000104;
  res := array_append(res, 'A reads own open-week pick: ' || n || ' (want 1)');
  begin
    insert into picks (team_id, game_id, week, pick)
    select ta, 999000102, week, 'Michigan' from all_games where "GameId" = 999000102;
    res := array_append(res, 'A saves pool pick after lock: ACCEPTED (want rejected)');
  exception when others then res := array_append(res, 'A saves pool pick after lock: rejected (want rejected)'); end;
  execute 'reset role';

  -- ===== member B sees its own =====
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from picks where team_id = tb and game_id between 999000101 and 999000103;
  res := array_append(res, 'B reads its own 3 picks: ' || n || ' (want 3)');
  execute 'reset role';

  -- ===== commissioner reveal-now =====
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into reveal_overrides (cfb_season, week, note)
  select cfb_season, week, 'prod_check' from all_games where "GameId" = 999000102
  on conflict (cfb_season, week) do update set reveal_at = now();
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
  select count(*) into n from picks where game_id = 999000102;
  res := array_append(res, 'anon reads pool pick after commissioner reveal-now: ' || n || ' (want 1)');
  select count(*) into n from picks where game_id = 999000103;
  res := array_append(res, 'anon reads later tiebreaker after reveal-now: ' || n || ' (want 0)');
  execute 'reset role';

  raise exception E'REVEAL GATE PROD CHECK (aborted, nothing kept):\n%', array_to_string(res, E'\n');
end $$;
rollback;
