-- Tiebreaker lock/reveal tests. THROWAWAY database only (tools/tiebreaker-lock/run.sh
-- builds one from tools/playoff-picks/mirror.sql). Kickoffs are relative to the
-- real clock, so the policies see them exactly as they would live.
--
-- Fixture, season 2031 (team 9001 = A, 9002 = B, 9003 = the commissioner):
--   week 14  G1  tiebreaker  kicked off an hour ago
--            G2  picked      kicks in 2 hours       (the week gate closed it at G1)
--            G3  tiebreaker  kicks in 26 hours      <- the case this change is for
--   week 12  G7  picked      kicks in 3 days
--            G8  tiebreaker  kicks in 4 days
--   week 17  G5  picked      kicks in an hour       (playoffs: per game)
--            G6  picked      kicked off an hour ago
-- B has a saved pick on every game.

\set ON_ERROR_STOP 1
set client_min_messages = notice;
reset role;
delete from picks where game_id between 31000 and 31999;
delete from all_games where "GameId" between 31000 and 31999;
delete from teams where team_id in (9001, 9002, 9003);

insert into teams (team_id, team_name, user_id, commissioner) values
  (9001, 'A', '00000000-0000-0000-0000-00000000000a', false),
  (9002, 'B', '00000000-0000-0000-0000-00000000000b', false),
  (9003, 'C', '00000000-0000-0000-0000-00000000000c', true);

insert into all_games ("GameId","Start (CT)","Away","Home","Status",picked,tiebreaker,week,cfb_season)
select id, (now() at time zone 'America/Chicago') + off, 'Away'||id, 'Home'||id, 'scheduled', p, t, w, 2031
  from (values (31001, interval '-1 hour',  false, true,  14),
               (31002, interval '2 hours',  true,  false, 14),
               (31003, interval '26 hours', false, true,  14),
               (31007, interval '3 days',   true,  false, 12),
               (31008, interval '4 days',   false, true,  12),
               (31005, interval '1 hour',   true,  false, 17),
               (31006, interval '-1 hour',  true,  false, 17)) v(id, off, p, t, w);

insert into picks (team_id, game_id, week, pick)
select 9002, "GameId", week, "Home" from all_games where "GameId" between 31000 and 31999;

do $$
declare
  a constant text := '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
  b constant text := '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';
  c constant text := '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}';
  n int; fails text[] := '{}'; passes int := 0;
begin
  -- ---- READS: another member (A) -------------------------------------------
  perform set_config('request.jwt.claims', a, true);
  execute 'set local role authenticated';

  select count(*) into n from picks where team_id = 9002 and game_id = 31003;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'A can read B''s tiebreaker pick before that game kicks off (G3)'::text); end if;
  select count(*) into n from picks where team_id = 9002 and game_id = 31001;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'A cannot read B''s tiebreaker pick after its kickoff (G1)'::text); end if;
  select count(*) into n from picks where team_id = 9002 and game_id = 31002;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'regular pick no longer reveals at the week''s first kickoff (G2)'::text); end if;
  select count(*) into n from picks where team_id = 9002 and game_id in (31007, 31008);
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'a week that has not started leaks picks (G7/G8)'::text); end if;
  select count(*) into n from picks where team_id = 9002 and game_id = 31005;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'playoff pick readable before its kickoff (G5)'::text); end if;
  select count(*) into n from picks where team_id = 9002 and game_id = 31006;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'playoff pick hidden after its kickoff (G6)'::text); end if;

  -- ---- WRITES: A inserts -------------------------------------------------------
  begin
    insert into picks (team_id, game_id, week, pick) values (9001, 31003, 14, 'Away31003');
    passes := passes + 1;
  exception when insufficient_privilege then
    fails := array_append(fails, 'A cannot save a tiebreaker pick before that game kicks off (G3)'::text);
  end;
  begin
    insert into picks (team_id, game_id, week, pick) values (9001, 31001, 14, 'Away31001');
    fails := array_append(fails, 'A saved a tiebreaker pick after its kickoff (G1)'::text);
  exception when insufficient_privilege then
    passes := passes + 1;
  end;
  begin
    insert into picks (team_id, game_id, week, pick) values (9001, 31002, 14, 'Away31002');
    fails := array_append(fails, 'A saved a regular pick after the week locked (G2)'::text);
  exception when insufficient_privilege then
    passes := passes + 1;
  end;
  begin
    insert into picks (team_id, game_id, week, pick) values (9001, 31005, 17, 'Away31005');
    passes := passes + 1;
  exception when insufficient_privilege then
    fails := array_append(fails, 'A cannot save a playoff pick before its kickoff (G5)'::text);
  end;
  execute 'reset role';

  -- ---- WRITES: B edits its own saved picks -----------------------------------
  perform set_config('request.jwt.claims', b, true);
  execute 'set local role authenticated';
  update picks set pick = 'Away31003' where team_id = 9002 and game_id = 31003;
  get diagnostics n = row_count;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'B cannot edit its tiebreaker pick before kickoff (G3)'::text); end if;
  begin
    update picks set pick = 'Away31001' where team_id = 9002 and game_id = 31001;
    get diagnostics n = row_count;
    if n = 0 then passes := passes + 1; else fails := array_append(fails, 'B edited its tiebreaker pick after kickoff (G1)'::text); end if;
  exception when insufficient_privilege then
    passes := passes + 1;
  end;
  begin
    insert into picks (team_id, game_id, week, pick) values (9002, 31001, 14, 'Away31001')
      on conflict (team_id, game_id) do update set pick = excluded.pick;   -- what picks.html sends
    fails := array_append(fails, 'B upserted its tiebreaker pick after kickoff (G1)'::text);
  exception when insufficient_privilege then
    passes := passes + 1;
  end;
  begin
    delete from picks where team_id = 9002 and game_id = 31001;
    get diagnostics n = row_count;
    if n = 0 then passes := passes + 1; else fails := array_append(fails, 'B deleted its tiebreaker pick after kickoff (G1)'::text); end if;
  end;
  execute 'reset role';

  -- ---- anon (signed out) ---------------------------------------------------
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
  select count(*) into n from picks where game_id = 31003;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'signed-out read of a tiebreaker pick before kickoff (G3)'::text); end if;
  select count(*) into n from picks where game_id = 31001;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'signed-out read of a started tiebreaker misses picks (G1)'::text); end if;
  execute 'reset role';

  -- ---- commissioner: exempt, as before ------------------------------------
  perform set_config('request.jwt.claims', c, true);
  execute 'set local role authenticated';
  select count(*) into n from picks where team_id = 9002 and game_id = 31003;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'commissioner cannot see a hidden tiebreaker pick (G3)'::text); end if;
  update picks set pick = 'Home31001' where team_id = 9002 and game_id = 31001;
  get diagnostics n = row_count;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'commissioner cannot fix a pick after kickoff (G1)'::text); end if;
  execute 'reset role';

  if cardinality(fails) > 0 then
    raise exception 'FAIL (% passed, % failed): %', passes, cardinality(fails), array_to_string(fails, '; ');
  end if;
  raise notice 'tiebreaker lock: all % checks passed', passes;
end $$;
