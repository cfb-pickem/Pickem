-- pick_progress tests. THROWAWAY database only (tools/pick-progress/run.sh).
-- Season 2031. Week 12: four pool games + one tiebreaker (not counted). A picked 2 of 4 (one by slots),
-- B all 4, C none. Playoffs: P1 kicked an hour ago (out of scope), P2 in 2 h, P3 in 26 h.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
insert into teams (team_id, team_name, user_id, commissioner) values
  (9101, 'A', '00000000-0000-0000-0000-0000000000a1', false),
  (9102, 'B', '00000000-0000-0000-0000-0000000000b1', false),
  (9103, 'C', '00000000-0000-0000-0000-0000000000c1', false);
insert into all_games ("GameId","Start (CT)","Away","Home","Status",picked,tiebreaker,week,cfb_season)
select id, (now() at time zone 'America/Chicago') + off, 'Away'||id, 'Home'||id, 'scheduled', p, t, w, 2031
  from (values (33001, interval '3 days', true, false, 12), (33002, interval '3 days 3 hours', true, false, 12),
               (33003, interval '3 days 6 hours', true, false, 12), (33004, interval '4 days', true, false, 12),
               (33005, interval '2 days', false, true, 12),
               (33011, interval '-1 hour', true, false, 17), (33012, interval '2 hours', true, false, 17),
               (33013, interval '26 hours', true, false, 17)) v(id, off, p, t, w);
insert into picks (team_id, game_id, week, pick, by_slots) values
  (9101, 33001, 12, 'Home33001', false), (9101, 33003, 12, null, true), (9101, 33002, 12, '  ', false),
  (9101, 33005, 12, 'Home33005', false),
  (9102, 33001, 12, 'Away33001', false), (9102, 33002, 12, 'Away33002', false),
  (9102, 33003, 12, 'Away33003', false), (9102, 33004, 12, 'Away33004', false),
  (9101, 33011, 17, 'Home33011', false), (9101, 33013, 17, 'Home33013', false),
  (9102, 33012, 17, 'Home33012', false), (9102, 33013, 17, 'Home33013', false);

do $$
declare r record; fails text[] := '{}'; passes int := 0; k int;
begin
  execute 'set local role anon';
  for r in select * from pick_progress(2031, 12) loop
    if r.team_name = 'A' and not (r.picked = 2 and r.total = 4 and r.first_missing_at is not null) then fails := array_append(fails, format('A week 12: %s/%s', r.picked, r.total)); end if;
    if r.team_name = 'B' and not (r.picked = 4 and r.total = 4 and r.first_missing_at is null) then fails := array_append(fails, format('B week 12: %s/%s %s', r.picked, r.total, r.first_missing_at)); end if;
    if r.team_name = 'C' and not (r.picked = 0 and r.total = 4) then fails := array_append(fails, format('C week 12: %s/%s', r.picked, r.total)); end if;
    passes := passes + 1;
  end loop;
  select (first_missing_at - (now() at time zone 'America/Chicago'))::text, picked into r from pick_progress(2031, 12) where team_name = 'A';
  -- A's earliest unpicked pool game is 33002 (blank pick), at +3d3h
  select count(*) into k from pick_progress(2031, 12) where team_name = 'A'
     and first_missing_at between (now() at time zone 'America/Chicago') + interval '3 days 2 hours'
                              and (now() at time zone 'America/Chicago') + interval '3 days 4 hours';
  if k = 1 then passes := passes + 1; else fails := array_append(fails, 'A first_missing_at is not 33002 (blank pick must not count)'); end if;
  for r in select * from pick_progress(2031, null) loop
    if r.team_name = 'A' and not (r.picked = 1 and r.total = 2) then fails := array_append(fails, format('A playoffs: %s/%s (kicked P1 must not count)', r.picked, r.total)); end if;
    if r.team_name = 'B' and not (r.picked = 2 and r.total = 2 and r.first_missing_at is null) then fails := array_append(fails, format('B playoffs: %s/%s', r.picked, r.total)); end if;
    if r.team_name = 'C' and not (r.picked = 0 and r.total = 2) then fails := array_append(fails, format('C playoffs: %s/%s', r.picked, r.total)); end if;
    passes := passes + 1;
  end loop;
  select count(*) into k from pick_progress(2031, 9);
  if k = 3 then passes := passes + 1; else fails := array_append(fails, format('empty week returns %s rows, want 3 (0 of 0)', k)); end if;
  execute 'reset role';
  if cardinality(fails) > 0 then
    raise exception 'FAIL (% passed, % failed): %', passes, cardinality(fails), array_to_string(fails, '; ');
  end if;
  raise notice 'pick_progress: all % checks passed', passes;
end $$;
