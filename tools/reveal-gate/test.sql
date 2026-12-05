-- Pick reveal gate tests. THROWAWAY database only (tools/reveal-gate/run.sh).
-- Kickoffs are relative to the real clock, so the policies see them as live.
--
-- Fixture, season 2031 (9001 = A, 9002 = B, 9003 = commissioner C, 9004 = Picky):
--   week 14  G1  tiebreaker  kicked an hour ago      (locks the week in the DB)
--            G2  pool        kicks in 2 hours        <- the 12-04 leak window
--            G3  tiebreaker  kicks in 26 hours
--   week 13  G4  pool        kicked an hour ago      (ordinary revealed week)
--   week 12  G7  pool        kicks in 3 days         (open week)
--   week 11  G9  tiebreaker  kicked an hour ago, G10 pool in 2 hours, override passed
--   week 10  G11 pool        kicks in an hour, override passed (not locked: stays hidden)
--   week 17  G5  playoff     kicks in an hour,  G6 playoff kicked an hour ago
-- B and Picky have a saved pick on every game.

\set ON_ERROR_STOP 1
set client_min_messages = notice;
reset role;
delete from picks where game_id between 32000 and 32999;
delete from reveal_overrides where cfb_season = 2031;
delete from all_games where "GameId" between 32000 and 32999;
delete from teams where team_id in (9001, 9002, 9003, 9004);

insert into teams (team_id, team_name, user_id, commissioner, is_exhibition) values
  (9001, 'A', '00000000-0000-0000-0000-00000000000a', false, false),
  (9002, 'B', '00000000-0000-0000-0000-00000000000b', false, false),
  (9003, 'C', '00000000-0000-0000-0000-00000000000c', true,  false),
  (9004, 'Picky', null, false, true);

insert into all_games ("GameId","Start (CT)","Away","Home","Status",picked,tiebreaker,week,cfb_season)
select id, (now() at time zone 'America/Chicago') + off, 'Away'||id, 'Home'||id, 'scheduled', p, t, w, 2031
  from (values (32001, interval '-1 hour',  false, true,  14),
               (32002, interval '2 hours',  true,  false, 14),
               (32003, interval '26 hours', false, true,  14),
               (32004, interval '-1 hour',  true,  false, 13),
               (32007, interval '3 days',   true,  false, 12),
               (32009, interval '-1 hour',  false, true,  11),
               (32010, interval '2 hours',  true,  false, 11),
               (32011, interval '1 hour',   true,  false, 10),
               (32005, interval '1 hour',   true,  false, 17),
               (32006, interval '-1 hour',  true,  false, 17)) v(id, off, p, t, w);

-- picks go in as postgres (the owner): RLS isn't forced on the owner
insert into picks (team_id, game_id, week, pick)
select tm, "GameId", week, "Home" from all_games, unnest(array[9002, 9004]) tm
 where "GameId" between 32000 and 32999;

insert into reveal_overrides (cfb_season, week, reveal_at, note) values
  (2031, 11, now() - interval '1 minute', 'test: passed, week locked'),
  (2031, 10, now() - interval '1 minute', 'test: passed, week NOT locked');

do $$
declare
  a constant text := '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
  b constant text := '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';
  c constant text := '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}';
  n int; j jsonb; fails text[] := '{}'; passes int := 0;
begin
  -- ---- READS: signed out (the public anon key) ---------------------------------
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
  select count(*) into n from picks where game_id = 32002;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'anon reads a pool pick after the DB lock but before the first pool kickoff (G2)'::text); end if;
  select count(*) into n from picks where game_id = 32004;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'anon cannot read a pool pick after the first pool kickoff (G4)'::text); end if;
  select count(*) into n from picks where game_id = 32007;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'anon reads a pick in an open week (G7)'::text); end if;
  select count(*) into n from picks where game_id = 32003;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'anon reads a tiebreaker pick before its kickoff (G3)'::text); end if;
  select count(*) into n from picks where game_id = 32001;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'anon cannot read a started tiebreaker (G1)'::text); end if;
  select count(*) into n from picks where game_id = 32010;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'commissioner reveal-now (passed override, week locked) does not open pool picks (G10)'::text); end if;
  select count(*) into n from picks where game_id = 32011;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'a passed override opened picks in a week that has not locked (G11)'::text); end if;
  select count(*) into n from picks where game_id = 32005;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'anon reads a playoff pick before its kickoff (G5)'::text); end if;
  select count(*) into n from picks where game_id = 32006;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'anon cannot read a started playoff pick (G6)'::text); end if;

  -- Picky's picks through picky_player(): same reveal
  j := picky_player(2031);
  select count(*) into n from jsonb_array_elements(j->'picks') e where (e->>'game_id')::bigint = 32002;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'picky_player shows Picky''s pool pick before the first pool kickoff (G2)'::text); end if;
  select count(*) into n from jsonb_array_elements(j->'picks') e where (e->>'game_id')::bigint in (32004, 32001, 32010, 32006);
  if n = 4 then passes := passes + 1; else fails := array_append(fails, format('picky_player misses revealed picks (%s of 4)', n)); end if;
  select count(*) into n from jsonb_array_elements(j->'picks') e where (e->>'game_id')::bigint in (32003, 32007, 32011, 32005);
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'picky_player shows an unrevealed pick'::text); end if;
  execute 'reset role';

  -- ---- READS + WRITES: member A ------------------------------------------------
  perform set_config('request.jwt.claims', a, true);
  execute 'set local role authenticated';
  select count(*) into n from picks where team_id = 9002 and game_id = 32002;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'A reads B''s pool pick before the reveal (G2)'::text); end if;
  select count(*) into n from picks where team_id = 9002 and game_id = 32004;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'A cannot read B''s revealed pick (G4)'::text); end if;
  begin
    insert into picks (team_id, game_id, week, pick) values (9001, 32007, 12, 'Away32007');
    passes := passes + 1;
  exception when insufficient_privilege then
    fails := array_append(fails, 'A cannot save a pick in an open week (G7)'::text);
  end;
  select count(*) into n from picks where team_id = 9001 and game_id = 32007;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'A cannot read back its own open-week pick (G7)'::text); end if;
  update picks set pick = 'Home32007' where team_id = 9001 and game_id = 32007;
  get diagnostics n = row_count;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'A cannot change its own open-week pick (G7)'::text); end if;
  begin
    insert into picks (team_id, game_id, week, pick) values (9001, 32002, 14, 'Away32002');
    fails := array_append(fails, 'A saved a pool pick after the week locked (G2)'::text);
  exception when insufficient_privilege then
    passes := passes + 1;
  end;
  begin
    insert into reveal_overrides (cfb_season, week) values (2031, 14);
    fails := array_append(fails, 'a member inserted a reveal override'::text);
  exception when insufficient_privilege then
    passes := passes + 1;
  end;
  execute 'reset role';

  -- ---- B sees its own picks before the reveal ----------------------------------
  perform set_config('request.jwt.claims', b, true);
  execute 'set local role authenticated';
  select count(*) into n from picks where team_id = 9002 and game_id in (32002, 32003, 32007);
  if n = 3 then passes := passes + 1; else fails := array_append(fails, 'B cannot see its own hidden picks'::text); end if;
  execute 'reset role';

  -- ---- commissioner: sees everything, and reveal-now opens week 14 ---------------
  perform set_config('request.jwt.claims', c, true);
  execute 'set local role authenticated';
  select count(*) into n from picks where team_id = 9002 and game_id = 32002;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'commissioner cannot see a hidden pick (G2)'::text); end if;
  insert into reveal_overrides (cfb_season, week, note) values (2031, 14, 'test reveal now')
    on conflict (cfb_season, week) do update set reveal_at = now();
  execute 'reset role';

  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
  select count(*) into n from picks where game_id = 32002;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'commissioner reveal-now did not open week 14 for anon (G2)'::text); end if;
  select count(*) into n from picks where game_id = 32003;
  if n = 0 then passes := passes + 1; else fails := array_append(fails, 'reveal-now opened a tiebreaker before its kickoff (G3)'::text); end if;
  j := picky_player(2031);
  select count(*) into n from jsonb_array_elements(j->'picks') e where (e->>'game_id')::bigint = 32002;
  if n = 1 then passes := passes + 1; else fails := array_append(fails, 'picky_player ignores reveal-now (G2)'::text); end if;
  execute 'reset role';

  if cardinality(fails) > 0 then
    raise exception 'FAIL (% passed, % failed): %', passes, cardinality(fails), array_to_string(fails, '; ');
  end if;
  raise notice 'reveal gate: all % checks passed', passes;
end $$;
