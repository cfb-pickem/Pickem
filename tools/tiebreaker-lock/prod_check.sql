-- Tiebreaker lock/reveal, checked on PRODUCTION as two real (non-commissioner)
-- members' sessions. The DO block ALWAYS raises at the end with the results,
-- so the whole transaction aborts and nothing here can persist.
--   cd ~/cfb-pickem && SUPABASE_ACCESS_TOKEN=... \
--     supabase db query --remote --workdir . --yes -f tools/tiebreaker-lock/prod_check.sql
-- The "error" it prints IS the report. Synthetic games 999000001-3 land in the
-- current week (Start (CT) decides cfb_season/week) and vanish with the abort.
-- Only meaningful during the regular season (weeks 0-15).
begin;
do $$
declare
  ua uuid; ta bigint; ub uuid; tb bigint;  -- two real non-commissioner members
  n int; res text[] := '{}';
  now_ct timestamp := now() at time zone 'America/Chicago';
  old_tb bigint; old_pick_team bigint;
begin
  select user_id, team_id into ua, ta from teams
   where active and not coalesce(commissioner,false) and not is_exhibition and user_id is not null order by team_id limit 1;
  select user_id, team_id into ub, tb from teams
   where active and not coalesce(commissioner,false) and not is_exhibition and user_id is not null and team_id <> ta order by team_id limit 1;

  -- synthetic games in a fake season (aborted with everything else)
  insert into all_games ("GameId","Start (CT)","Away","Home","Status",picked,tiebreaker,week) values
    (999000001, now_ct - interval '1 hour',  'Nebraska','Iowa','scheduled', false, true,  14),
    (999000002, now_ct + interval '2 hours', 'Michigan','Ohio State','scheduled', true,  false, 14),
    (999000003, now_ct + interval '26 hours','USC','UCLA','scheduled', false, true,  14);
  select count(*) into n from all_games where "GameId" between 999000001 and 999000003 and week = 14;
  res := array_append(res, 'fixture week kept=' || n);
  insert into picks (team_id, game_id, week, pick)
  select tb, "GameId", 14, "Home" from all_games where "GameId" between 999000001 and 999000003;

  -- ===== as member A =====
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from picks where team_id = tb and game_id = 999000003;
  res := array_append(res, 'A reads B pre-kickoff tiebreaker (week already started): ' || n || ' (want 0)');
  select count(*) into n from picks where team_id = tb and game_id = 999000001;
  res := array_append(res, 'A reads B post-kickoff tiebreaker: ' || n || ' (want 1)');
  select count(*) into n from picks where team_id = tb and game_id = 999000002;
  res := array_append(res, 'A reads B regular pick, week locked by the tiebreaker: ' || n || ' (want 1, unchanged)');
  select count(*) into n from picks p join all_games g on g."GameId" = p.game_id
   where g.cfb_season = 2026 and g.tiebreaker and p.team_id <> ta and p.game_id < 999000000;
  res := array_append(res, 'A reads others'' real 2026 week-14 tiebreaker picks: ' || n || ' (want 0)');
  begin
    insert into picks (team_id, game_id, week, pick) values (ta, 999000003, 14, 'USC');
    res := array_append(res, 'A saves pre-kickoff tiebreaker pick: ok (want ok)');
  exception when others then res := array_append(res, 'A saves pre-kickoff tiebreaker pick: REJECTED ' || sqlerrm || ' (want ok)'); end;
  begin
    insert into picks (team_id, game_id, week, pick) values (ta, 999000001, 14, 'Nebraska');
    res := array_append(res, 'A saves post-kickoff tiebreaker pick: ACCEPTED (want rejected)');
  exception when others then res := array_append(res, 'A saves post-kickoff tiebreaker pick: rejected [' || sqlstate || '] ' || sqlerrm); end;
  -- a real past tiebreaker A actually picked (2025)
  select p.game_id into old_tb from picks p join all_games g on g."GameId" = p.game_id
   where p.team_id = ta and g.tiebreaker and g.cfb_season = 2025 limit 1;
  if old_tb is not null then
    begin
      update picks set pick = case when pick = g."Home" then g."Away" else g."Home" end
        from all_games g where g."GameId" = picks.game_id and picks.team_id = ta and picks.game_id = old_tb;
      get diagnostics n = row_count;
      res := array_append(res, 'A edits own real 2025 tiebreaker pick after kickoff: ' || n || ' rows changed (want 0)');
    exception when others then res := array_append(res, 'A edits own real 2025 tiebreaker pick: rejected [' || sqlstate || ']'); end;
  else
    res := array_append(res, 'A has no 2025 tiebreaker pick to try');
  end if;
  execute 'reset role';

  -- ===== as member B: edit own picks =====
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update picks set pick = 'USC' where team_id = tb and game_id = 999000003;
  get diagnostics n = row_count;
  res := array_append(res, 'B edits own pre-kickoff tiebreaker pick: ' || n || ' (want 1)');
  update picks set pick = 'Nebraska' where team_id = tb and game_id = 999000001;
  get diagnostics n = row_count;
  res := array_append(res, 'B edits own post-kickoff tiebreaker pick: ' || n || ' (want 0)');
  begin
    insert into picks (team_id, game_id, week, pick) values (tb, 999000001, 14, 'Nebraska')
      on conflict (team_id, game_id) do update set pick = excluded.pick;
    res := array_append(res, 'B upserts post-kickoff tiebreaker (what picks.html sends): ACCEPTED (want rejected)');
  exception when others then res := array_append(res, 'B upserts post-kickoff tiebreaker: rejected [' || sqlstate || ']'); end;
  execute 'reset role';

  raise exception E'RESULTS (transaction aborted on purpose, nothing saved):\n%', array_to_string(res, E'\n');
end $$;
rollback;
