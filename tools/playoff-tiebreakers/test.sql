-- playoff_compute tiebreaker tests. THROWAWAY database only (tools/playoff-tiebreakers/run.sh).
--
-- Fixture, season 2026 (last_pool_week = 14): one graded pool game a week, weeks 1-14.
-- T1 14 pts, T2 13, T3 12, T4 and T5 10 each with identical picks, so T4/T5 tie for the last spot.
-- Tiebreakers: a CCG in week 14 (both T4 and T5 right) and Army-Navy in week 15 (like 2026's Dec 12).
--   A: Army-Navy graded, only T5 right      -> decided by army_navy (not conf), T5 is seed 4
--   B: Army-Navy pending, not kicked off,  T4 and T5 picked the same side -> waiting_on army_navy
--      (comparing secret picks would have skipped it and told the caller they agree)
--   C: Army-Navy pending, kicked off, same side -> not waiting (picks are public by then)
--   D: Celebration Bowl in week 15 graded, only T5 right -> counted as celebration, not conf

\set ON_ERROR_STOP 1
set client_min_messages = notice;

create or replace function pg_temp.base() returns void language plpgsql as $$
declare w int; i int; pts int[] := array[14,13,12,10,10];
begin
  delete from picks; delete from all_games; delete from playoffs; delete from teams;
  for i in 1..5 loop
    insert into teams (team_id, team_name, active) values (9000+i, 'T'||i, true);
  end loop;
  for w in 1..14 loop
    insert into all_games ("GameId","Start (CT)","Away","Home","Status",line,winner,picked,week,cfb_season,tiebreaker)
    values (2026000+w, '2026-08-29 11:00'::timestamp + (w-1) * interval '7 days', 'A'||w, 'H'||w, 'final', -3, 'H'||w, true, w, 2026, false);
    for i in 1..5 loop
      insert into picks (team_id, game_id, pick) values (9000+i, 2026000+w, case when w <= pts[i] then 'H'||w else 'A'||w end);
    end loop;
  end loop;
  -- week 14 conference title game, graded, T4 and T5 both right
  insert into all_games ("GameId","Start (CT)","Away","Home","Status",line,winner,picked,week,cfb_season,tiebreaker)
  values (2026101, '2026-12-05 19:00', 'North Texas', 'UTSA', 'final', -3, 'UTSA', false, 14, 2026, true);
  insert into picks (team_id, game_id, pick) select team_id, 2026101, 'UTSA' from teams;
end $$;

create or replace function pg_temp.army_navy(p_winner text, p_start timestamp, p_t4 text, p_t5 text) returns void language plpgsql as $$
begin
  insert into all_games ("GameId","Start (CT)","Away","Home","Status",line,winner,picked,week,cfb_season,tiebreaker)
  values (2026102, p_start, 'Army', 'Navy', case when p_winner is null then 'scheduled' else 'final' end, -3, p_winner, false, 15, 2026, true);
  insert into picks (team_id, game_id, pick) values (9004, 2026102, p_t4), (9005, 2026102, p_t5);
end $$;

do $$
declare r jsonb; fails text[] := '{}'; passes int := 0; s jsonb;
begin
  -- A
  perform pg_temp.base();
  perform pg_temp.army_navy('Navy', '2026-12-12 14:00', 'Army', 'Navy');
  r := playoff_compute(2026, false, '2026-12-20 12:00+00');
  if r->'cut_tie'->>'decided_by' = 'army_navy' then passes := passes + 1;
  else fails := array_append(fails, format('A: cut decided by %s, want army_navy', r->'cut_tie'->>'decided_by')); end if;
  if r->'qualifiers'->3->>'team_name' = 'T5' then passes := passes + 1;
  else fails := array_append(fails, format('A: seed 4 is %s, want T5', r->'qualifiers'->3->>'team_name')); end if;
  select e into s from jsonb_array_elements(r->'standings') e where e->>'team_name' = 'T5';
  if (s->>'conf')::int = 1 and (s->>'army_navy')::int = 1 then passes := passes + 1;
  else fails := array_append(fails, format('A: T5 conf=%s army_navy=%s, want 1 and 1', s->>'conf', s->>'army_navy')); end if;
  if r->'tiebreakers'->>'conf' = 'graded' and r->'tiebreakers'->>'army_navy' = 'graded' then passes := passes + 1;
  else fails := array_append(fails, 'A: tiebreaker states ' || (r->'tiebreakers')::text); end if;

  -- B
  perform pg_temp.base();
  perform pg_temp.army_navy(null, (now() at time zone 'America/Chicago')::timestamp + interval '7 days', 'Army', 'Army');
  r := playoff_compute(2026, false, '2026-12-20 12:00+00');
  if r->'cut_tie'->>'waiting_on' = 'army_navy' then passes := passes + 1;
  else fails := array_append(fails, format('B: waiting_on %s, want army_navy (pending picks before kickoff must not be compared)', coalesce(r->'cut_tie'->>'waiting_on', 'null'))); end if;
  if r->'tiebreakers'->>'conf' = 'graded' then passes := passes + 1;
  else fails := array_append(fails, format('B: conf state %s, want graded (pending Army-Navy is not a CCG)', r->'tiebreakers'->>'conf')); end if;
  -- p_now can't be used to get round it
  r := playoff_compute(2026, false, '2030-01-01 00:00+00');
  if r->'cut_tie'->>'waiting_on' = 'army_navy' then passes := passes + 1;
  else fails := array_append(fails, 'B: a future p_now unlocks the pending-pick comparison'); end if;

  -- C
  perform pg_temp.base();
  perform pg_temp.army_navy(null, (now() at time zone 'America/Chicago')::timestamp - interval '1 hour', 'Army', 'Army');
  r := playoff_compute(2026, false, '2026-12-20 12:00+00');
  if r->'cut_tie'->>'waiting_on' is null then passes := passes + 1;
  else fails := array_append(fails, format('C: waiting_on %s after kickoff with identical picks, want null', r->'cut_tie'->>'waiting_on')); end if;
  delete from picks where game_id = 2026102 and team_id = 9005;
  insert into picks (team_id, game_id, pick) values (9005, 2026102, 'Navy');
  r := playoff_compute(2026, false, '2026-12-20 12:00+00');
  if r->'cut_tie'->>'waiting_on' = 'army_navy' then passes := passes + 1;
  else fails := array_append(fails, 'C: different picks after kickoff should wait on army_navy'); end if;

  -- D
  perform pg_temp.base();
  insert into all_games ("GameId","Start (CT)","Away","Home","Status",line,winner,picked,week,cfb_season,tiebreaker)
  values (2026103, '2026-12-12 11:00', 'Jackson State', 'Howard', 'final', -3, 'Howard', false, 15, 2026, true);
  insert into picks (team_id, game_id, pick) values (9004, 2026103, 'Jackson State'), (9005, 2026103, 'Howard');
  r := playoff_compute(2026, false, '2026-12-20 12:00+00');
  select e into s from jsonb_array_elements(r->'standings') e where e->>'team_name' = 'T5';
  if (s->>'conf')::int = 1 and (s->>'celebration')::int = 1 then passes := passes + 1;
  else fails := array_append(fails, format('D: T5 conf=%s celebration=%s, want 1 and 1', s->>'conf', s->>'celebration')); end if;

  if cardinality(fails) > 0 then
    raise exception 'FAIL (% passed, % failed): %', passes, cardinality(fails), array_to_string(fails, '; ');
  end if;
  raise notice 'playoff tiebreakers: all % checks passed', passes;
end $$;
