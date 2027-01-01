-- THROWAWAY database only (run.sh). A = a playoff member, B = another one. WF = the Rose Bowl, OTH = another playoff game.
set client_min_messages = notice;
insert into teams (team_id, team_name, user_id) values
  (9001, 'A', '00000000-0000-0000-0000-00000000000a'), (9002, 'B', '00000000-0000-0000-0000-00000000000b');
insert into all_games ("GameId","Start (CT)","Away","Home","Status",picked,tiebreaker,week,cfb_season)
values (401874321, now() at time zone 'America/Chicago', 'Texas', 'Wake Forest', 'scheduled', true, false, 18, 2026),
       (77, now() at time zone 'America/Chicago', 'BYU', 'Georgia', 'scheduled', true, false, 18, 2026);
insert into picks (team_id, game_id, week, pick) values
  (9001, 401874321, 18, 'Texas'), (9002, 401874321, 18, 'Texas'), (9001, 77, 18, 'BYU'), (9002, 77, 18, 'BYU');

-- mins = minutes since the scheduled start; seen = seconds since ESPN was last heard (null = never)
create function pg_temp.at(mins numeric, seen numeric, closed boolean default false) returns void language sql as $$
  update all_games set "Start (CT)" = (now() at time zone 'America/Chicago') - mins * interval '1 minute', "Status" = 'scheduled', winner = null;
  update pick_kick_watch set seen_at = now() - seen * interval '1 second', delayed = false, closed_at = case when closed then now() end;
$$;
-- one pass of the real feed function
create function pg_temp.espn(state text, name text, per int default 0) returns void language sql as $$
  select apply_espn_scoreboard(jsonb_build_object('events', jsonb_agg(jsonb_build_object('id', g, 'status',
    jsonb_build_object('period', per, 'displayClock', '0:00', 'type', jsonb_build_object('state', state, 'name', name)),
    'competitions', jsonb_build_array(jsonb_build_object('competitors', '[]'::jsonb)))))) from unnest(array['401874321','77']) g;
$$;
-- what member A can really do through the policies: 'open/hidden', 'locked/shown' ...
create function pg_temp.try_(g bigint) returns text language plpgsql as $$
declare n int; m int; begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
  set local role authenticated;
  update picks set pick = (select case when p.pick = a."Away" then a."Home" else a."Away" end from picks p join all_games a on a."GameId" = p.game_id
                            where p.team_id = 9001 and p.game_id = g) where team_id = 9001 and game_id = g;
  get diagnostics n = row_count;
  select count(*) into m from picks where team_id = 9002 and game_id = g;
  reset role;
  return case n when 1 then 'open' else 'locked' end || '/' || case m when 0 then 'hidden' else 'shown' end;
end $$;
create function pg_temp.want(what text, g bigint, expected text) returns void language plpgsql as $$
declare got text := pg_temp.try_(g); begin
  raise notice '% % (%)', case when got = expected then 'PASS' else 'FAIL' end, what, got;
end $$;

do $$ begin
  perform pg_temp.at(-5, 20);              perform pg_temp.want('before the scheduled start', 401874321, 'open/hidden');
  perform pg_temp.at(-5, null);            perform pg_temp.want('before the scheduled start, feed never heard', 401874321, 'open/hidden');
  perform pg_temp.at(9, 20);               perform pg_temp.want('9 min late, ESPN says not started', 401874321, 'open/hidden');
                                           perform pg_temp.want('another playoff game at the same moment', 77, 'locked/shown');
  perform pg_temp.espn('pre', 'STATUS_SCHEDULED'); perform pg_temp.want('another look from ESPN, still not started', 401874321, 'open/hidden');
  perform pg_temp.espn('in', 'STATUS_IN_PROGRESS', 1); perform pg_temp.want('ESPN says it kicked off', 401874321, 'locked/shown');
  perform pg_temp.espn('pre', 'STATUS_SCHEDULED'); perform pg_temp.want('ESPN flickers back to not started', 401874321, 'locked/shown');
  perform pg_temp.at(9, 121);              perform pg_temp.want('feed silent for 2 minutes', 401874321, 'locked/shown');
  perform pg_temp.espn('pre', 'STATUS_SCHEDULED'); perform pg_temp.want('feed comes back after that', 401874321, 'locked/shown');
  perform pg_temp.at(0.1, null);           perform pg_temp.want('feed never heard from', 401874321, 'locked/shown');
  perform pg_temp.at(61, 20);              perform pg_temp.want('61 min late, no word of a delay', 401874321, 'locked/shown');
  perform pg_temp.at(50, 20); perform pg_temp.espn('in', 'STATUS_DELAYED', 0);
  update all_games set "Start (CT)" = "Start (CT)" - interval '40 minutes';
                                           perform pg_temp.want('90 min late, ESPN says delayed before the kick', 401874321, 'open/hidden');
  perform pg_temp.espn('in', 'STATUS_DELAYED', 2); perform pg_temp.want('a delay in the second quarter', 401874321, 'locked/shown');
  perform pg_temp.at(-60, 20); perform pg_temp.espn('in', 'STATUS_IN_PROGRESS', 1); perform pg_temp.at(5, 20);
  perform pg_temp.want('a wrong "started" an hour early does not stick', 401874321, 'open/hidden');
  perform pg_temp.at(9, 20, true);         perform pg_temp.want('after undo.sql, past the scheduled start', 401874321, 'locked/shown');
  perform pg_temp.at(-5, 20, true);        perform pg_temp.want('after undo.sql, before it', 401874321, 'open/hidden');
end $$;
