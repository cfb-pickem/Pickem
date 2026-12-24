-- all_games -> open pages (20261225130000). realtime.send is a stand-in that writes down what it was asked.
\set ON_ERROR_STOP 1
truncate all_games;
insert into all_games ("GameId","Start (CT)","Away","Home",line,picked,"Status",home_espn_id)
values (401869534, '2026-12-05 19:00', 'UCLA', 'Indiana', -13.5, true, 'scheduled', 84);

-- no Realtime at all: the score still lands
select public.apply_espn_scoreboard(:'live_ids'::jsonb);
select case when "HomePts" = 24 then 'PASS' else 'FAIL' end || ' no Realtime: the score still lands' from all_games;

create schema realtime;
create table realtime.sent (payload jsonb, event text, topic text, private boolean);
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as
  $$ insert into realtime.sent values (payload, event, topic, private) $$;
update all_games set "HomePts" = "HomePts";
select case when count(*) = 0 then 'PASS' else 'FAIL' end || ' nothing changed: nothing sent' from realtime.sent;
select public.apply_espn_scoreboard(:'agrees'::jsonb);
select case when count(*) >= 1 and bool_and(event = 'changed' and topic = 'all-games' and not private and payload->>'GameId' = '401869534')
  and bool_or(payload->>'winner' = 'Indiana') then 'PASS' else 'FAIL' end || ' the final is sent, with its winner' from realtime.sent;
