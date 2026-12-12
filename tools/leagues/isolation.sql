-- Multi-league proof, run by tools/leagues/test_isolation.sh against a LOCAL database that has the production
-- schema and none of the league migrations yet. Everything happens in one transaction that is rolled back.
--
--   1. seed a made-up league 1 (four teams, picks on a locked week and an open week, playoff seeds)
--   2. snapshot what anon, a member and the commissioner can see and what league 1's functions return
--   3. apply the four league migrations
--   4. snapshot again: must be identical (zero behavior change)
--   5. create two made-up private leagues B and C through the real RPCs (create_league, invites, join_league)
--   6. snapshot league 1 again: still identical (their rows don't leak into league 1's lists or race)
--   7. isolation asserts: B can't see C (or a members-only league 1), outsiders can't claim or pick for a
--      team, a league-1 commissioner has no powers in B, B's commissioner has none in league 1 ...
-- No real names, handles or ids anywhere: every person here is invented.
\set ON_ERROR_STOP 1
begin;

create schema mltest;
create table mltest.codes (k text primary key, code text);
grant all on mltest.codes to anon, authenticated;
create table mltest.snap (stage text, label text, body jsonb, primary key (stage, label));
grant usage on schema mltest to anon, authenticated;
grant insert, select on mltest.snap to anon, authenticated;
create function mltest.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'ISOLATION FAIL: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;
grant execute on function mltest.ok(boolean, text) to anon, authenticated;
-- rows a write touched, run as whoever is calling (RLS applies)
create function mltest.rows(q text) returns int language plpgsql as $$
declare n int;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function mltest.rows(text) to anon, authenticated;
-- run the rest of a statement as someone: select mltest.as_user('<uuid>') then set role authenticated
create function mltest.claims(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(u::text, ''), true);
$$;
grant execute on function mltest.claims(uuid) to anon, authenticated;

-- ---- 1. league 1 fixture ---------------------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'commish@example.test'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'member2@example.test'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'member3@example.test'),
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bot@example.test'),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bcommish@example.test'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bmember@example.test'),
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ccommish@example.test'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cmember@example.test');

insert into public.teams (team_id, team_name, user_id, commissioner, active, is_exhibition) values
  (9001, 'Alpha Owls',   '10000000-0000-0000-0000-000000000001', true,  true, false),
  (9002, 'Bravo Bears',  '10000000-0000-0000-0000-000000000002', false, true, false),
  (9003, 'Cobalt Crows', '10000000-0000-0000-0000-000000000003', false, true, false),
  (9004, 'Delta Dingos', null,                                   false, true, false),  -- unclaimed
  (9009, 'Bot Exhibit',  '10000000-0000-0000-0000-000000000009', false, true, true);

insert into public.logos ("Team") values ('Aville'), ('Bton'), ('Cburg'), ('Dport'), ('Eford'), ('Fwood')
  on conflict do nothing;

alter table public.all_games disable trigger trg_set_week_on_write;  -- pin the weeks (rolled back)
insert into public.all_games ("GameId", "Start (CT)", "Away", "Home", line, picked, tiebreaker, week, "Status", winner) values
  -- week 5: kicked off and final, so every week-5 pick is locked and revealed
  (8001, (now() at time zone 'America/Chicago') - interval '300 days', 'Aville', 'Bton', -3.5, true, false, 5, 'final', 'Bton'),
  (8002, (now() at time zone 'America/Chicago') - interval '300 days', 'Cburg', 'Dport',  2.5, true, false, 5, 'final', 'Cburg'),
  -- week 14: nothing has kicked off: open, picks hidden from everyone but their owner
  (8003, (now() at time zone 'America/Chicago') + interval '5 days',   'Eford', 'Fwood', -7.5, true, false, 14, null, null),
  -- a playoff game (week 16), still open
  (8004, (now() at time zone 'America/Chicago') + interval '6 days',   'Aville', 'Dport', -1.5, true, false, 16, null, null);

insert into public.picks (team_id, week, game_id, pick) values
  (9001, 5, 8001, 'Bton'), (9001, 5, 8002, 'Dport'),
  (9002, 5, 8001, 'Aville'), (9002, 5, 8002, 'Cburg'),
  (9003, 5, 8001, 'Bton'), (9003, 5, 8002, 'Cburg'),
  (9001, 14, 8003, 'Eford'), (9002, 14, 8003, 'Fwood');

insert into public.playoffs (team_id, season, seed, source)
select 9003, cfb_season, 1, 'commissioner' from public.all_games where "GameId" = 8004;

-- ---- 2. snapshot helper: everything league 1 shows, as one role ----------------------------------------------------
create function mltest.snapshot(p_label text) returns void language plpgsql as $$
declare p_stage text := current_setting('mltest.stage');
        season int := (select cfb_season from public.all_games where "GameId" = 8001);
begin
  insert into mltest.snap values (p_stage, p_label, jsonb_build_object(
    'teams',  (select coalesce(jsonb_agg(jsonb_build_object('id', team_id, 'name', team_name, 'user', user_id,
                                         'c', commissioner) order by team_id), '[]') from public.teams),
    'picks',  (select coalesce(jsonb_agg(jsonb_build_object('t', team_id, 'g', game_id, 'p', pick)
                                         order by team_id, game_id), '[]') from public.picks),
    'seeds',  (select coalesce(jsonb_agg(jsonb_build_object('t', team_id, 's', seed) order by seed), '[]')
                 from public.playoffs),
    'progress', (select coalesce(jsonb_agg(to_jsonb(x) order by x.team_id), '[]')
                   from public.pick_progress(season, 14) x),
    'submitted', (select coalesce(jsonb_agg(to_jsonb(x) order by x.team_id), '[]')
                   from public.submission_status(season, 5) x),
    'race', (select public.playoff_compute(season, false) -> 'standings'),
    'owns', (select jsonb_agg(public.owns_team(t)) from unnest(array[9001, 9002, 9003, 9004]) t),
    'commish', (select public.is_commissioner()),
    'blocked', (select jsonb_agg(public.playoff_pick_blocked(t, 8004)) from unnest(array[9001, 9002, 9003]) t)));
end $$;
grant execute on function mltest.snapshot(text) to anon, authenticated;

\set snap_roles 'select mltest.claims(null); set role anon; select mltest.snapshot(''anon''); reset role; select mltest.claims(''10000000-0000-0000-0000-000000000001''); set role authenticated; select mltest.snapshot(''commish''); reset role; select mltest.claims(''10000000-0000-0000-0000-000000000002''); set role authenticated; select mltest.snapshot(''member''); reset role;'

select set_config('mltest.stage', 'before', false);
:snap_roles

-- ---- 3. the migrations -----------------------------------------------------------------------------------------
\i :migdir/20261212130000_leagues.sql
\i :migdir/20261212130100_leagues_rls.sql
\i :migdir/20261212130200_leagues_rpcs.sql
\i :migdir/20261212130300_leagues_scope_league_one.sql

-- ---- 4. same view of league 1 ---------------------------------------------------------------------------------
select set_config('mltest.stage', 'after', false);
:snap_roles

select mltest.ok((select count(*) from mltest.snap a join mltest.snap b on a.label = b.label
                   where a.stage = 'before' and b.stage = 'after' and a.body = b.body) = 3,
                 'league 1 reads, progress, submissions, race and permissions are identical after the migrations');
select mltest.ok((select count(*) from public.teams where league_id <> 1) = 0
                 and (select count(*) from public.picks where league_id <> 1) = 0, 'every existing row is league 1');
select mltest.ok((select public_read from public.leagues where id = 1)
                 and (select commissioner_user_id from public.leagues where id = 1) = '10000000-0000-0000-0000-000000000001',
                 'league 1 is public and its commissioner came from the teams table');

-- ---- 5. leagues B and C through the real RPCs --------------------------------------------------------------------
-- a stranger can't create a league while self-serve is off
select mltest.claims('20000000-0000-0000-0000-000000000001');
set role authenticated;
do $$ begin
  perform public.create_league('League B', 'league-b', 'B Commish Team');
  raise exception 'ISOLATION FAIL: create_league allowed with self-serve off';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: create_league refused while leagues_self_serve is off (%)', sqlerrm;
end $$;
reset role;
update public.site_flags set enabled = true where name = 'leagues_self_serve';  -- the operator turns it on

select mltest.claims('20000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.ok((public.create_league('League B', 'league-b', 'B Commish Team') ->> 'slug') = 'league-b', 'B created');
insert into mltest.codes values ('b', public.create_league_invite((select id from public.leagues where slug = 'league-b'), 5, 7));
reset role;

select mltest.claims('30000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.ok((public.create_league('League C', 'league-c', 'C Commish Team') ->> 'slug') = 'league-c', 'C created');
insert into mltest.codes values ('c', public.create_league_invite((select id from public.leagues where slug = 'league-c'), 5, 7));
-- someone else's league: no invites
do $$ begin
  perform public.create_league_invite(1);
  raise exception 'ISOLATION FAIL: invite into league 1';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: C''s commissioner can''t invite into league 1 (%)', sqlerrm;
end $$;
reset role;

select mltest.claims('20000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((public.invite_preview((select code from mltest.codes where k = 'b')) ->> 'name') = 'League B', 'invite preview');
select mltest.ok((public.join_league((select code from mltest.codes where k = 'b'), 'B Member Team') ->> 'already') = 'false', 'B member joined');
select mltest.ok((public.join_league((select code from mltest.codes where k = 'b'), 'whatever') ->> 'already') = 'true', 'joining twice is a no-op');
reset role;
select mltest.claims('30000000-0000-0000-0000-000000000002');
set role authenticated;
select public.join_league((select code from mltest.codes where k = 'c'), 'C Member Team');
reset role;
-- league 1's commissioner also plays in B, as a plain member
select mltest.claims('10000000-0000-0000-0000-000000000001');
set role authenticated;
select public.join_league((select code from mltest.codes where k = 'b'), 'Alpha In B');
select mltest.ok((select count(*) from public.my_leagues()) = 2, 'my_leagues: league 1 (by teams.user_id) and B');
reset role;

insert into mltest.codes select 'id' || right(slug, 1), id::text from public.leagues where slug in ('league-b', 'league-c');

-- league 1's commissioner can't hand out invites to league 1 (it has its own claim flow)
select mltest.claims('10000000-0000-0000-0000-000000000001');
set role authenticated;
do $$ begin
  perform public.create_league_invite(1);
  raise exception 'ISOLATION FAIL: invite into league 1';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: no invites into league 1, even from its commissioner (%)', sqlerrm;
end $$;
reset role;

-- picks in B and C: a revealed (week 5) one and an open (week 14) one each
select mltest.claims('20000000-0000-0000-0000-000000000002');
set role authenticated;
-- league_id sent by the client is ignored: the trigger files it under the team's league
insert into public.picks (team_id, week, game_id, pick, league_id)
  select team_id, 14, 8003, 'Fwood', 1 from public.my_leagues() where slug = 'league-b';
reset role;
-- week 5 is locked, so the fixture writes those as the service would
insert into public.picks (team_id, week, game_id, pick)
select t.team_id, 5, 8001, 'Aville' from public.teams t where t.league_id in (select id from public.leagues where slug in ('league-b', 'league-c'));
select mltest.claims('30000000-0000-0000-0000-000000000002');
set role authenticated;
insert into public.picks (team_id, week, game_id, pick)
  select team_id, 14, 8003, 'Eford' from public.my_leagues() where slug = 'league-c';
reset role;

select mltest.ok((select count(*) from public.picks p join public.teams t using (team_id)
                   where p.league_id <> t.league_id) = 0, 'every pick is filed under its team''s league');
select mltest.ok((select league_id from public.picks where game_id = 8003 and pick = 'Fwood'
                   and team_id = (select team_id from public.teams where team_name = 'B Member Team'))
                 = (select id from public.leagues where slug = 'league-b'), 'a spoofed league_id is overwritten');

-- ---- 6. league 1 unchanged with B and C in the tables ------------------------------------------------------------
-- (the commissioner now also sees B through my_leagues, but every league-1 read below is filtered the way the
--  site and Picky filter it; the raw table reads are compared for anon and the member, who aren't in B)
select set_config('mltest.stage', 'withbc', false);
:snap_roles
select mltest.ok((select a.body = b.body from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'anon' and b.label = 'anon'),
                 'anon sees exactly the same league 1 with B and C present');
select mltest.ok((select a.body = b.body from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'member' and b.label = 'member'),
                 'a league-1 member sees exactly the same with B and C present');
select mltest.ok((select (a.body - 'teams' - 'picks') = (b.body - 'teams' - 'picks') from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'commish' and b.label = 'commish'),
                 'league 1 commissioner: progress, submissions, race, seeds, permissions unchanged');
select mltest.ok((select (b.body -> 'teams') @> (a.body -> 'teams') from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'commish' and b.label = 'commish'),
                 'league 1 commissioner still sees every league 1 team (plus B, where they play)');

-- ---- 7. isolation ---------------------------------------------------------------------------------------------
-- anon: public league 1 only
select mltest.claims(null);
set role anon;
select mltest.ok((select count(*) from public.teams where league_id <> 1) = 0, 'anon: no B/C teams');
select mltest.ok((select count(*) from public.picks where league_id <> 1) = 0, 'anon: no B/C picks');
select mltest.ok((select count(*) from public.leagues) = 1, 'anon: only the public league is listed');
select mltest.ok((select count(*) from public.league_pick_progress((select code::bigint from mltest.codes where k = 'idc'), 2026, 14)) = 0,
                 'anon: league_pick_progress of a private league is empty');
reset role;

-- B member: B + public league 1; never C
select mltest.claims('20000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.teams t join public.leagues l on l.id = t.league_id where l.slug = 'league-c') = 0,
                 'B member: C''s teams are invisible');
select mltest.ok((select count(*) from public.picks p join public.leagues l on l.id = p.league_id where l.slug = 'league-c') = 0,
                 'B member: C''s picks are invisible, revealed or not');
select mltest.ok((select count(*) from public.leagues where slug = 'league-c') = 0, 'B member: C isn''t even listed');
select mltest.ok((select count(*) from public.league_members m join public.leagues l on l.id = m.league_id where l.slug = 'league-c') = 0,
                 'B member: C''s member list is invisible');
select mltest.ok((select count(*) from public.league_submission_status((select code::bigint from mltest.codes where k = 'idc'), 2026, 5)) = 0,
                 'B member: C''s submission list is empty');
select mltest.ok((select count(*) from public.picks p join public.leagues l on l.id = p.league_id where l.slug = 'league-b' and p.game_id = 8001) = 3,
                 'B member: B''s revealed picks are visible');
select mltest.ok((select count(*) from public.picks p join public.leagues l on l.id = p.league_id where l.slug = 'league-b' and p.game_id = 8003) = 1,
                 'B member: only their own open pick in B (others stay hidden)');
select mltest.ok((select count(*) from public.league_invites) = 0, 'B member: invite codes are commissioner-only');
-- can't claim, rename or pick for a team in C or league 1
select mltest.ok(mltest.rows($q$update public.teams set user_id = auth.uid() where team_name = 'C Member Team'$q$) = 0,
                 'B member: can''t claim a C team');
do $$ begin
  insert into public.picks (team_id, week, game_id, pick) values ((select team_id from public.teams where team_name = 'Bravo Bears'), 14, 8003, 'Eford');
  raise exception 'ISOLATION FAIL: B member picked for a league 1 team';
exception when insufficient_privilege then raise notice 'ok: B member can''t pick for a league 1 team';
end $$;
do $$ begin
  insert into public.picks (team_id, week, game_id, pick) values (9001, 14, 8003, 'Eford');
  raise exception 'ISOLATION FAIL: B member picked for league 1 commissioner''s team';
exception when insufficient_privilege or unique_violation then raise notice 'ok: B member can''t write league 1 picks';
end $$;
-- slots picks are a league-1 feature
do $$ begin
  update public.picks set pick = null, by_slots = true
   where team_id = (select team_id from public.my_leagues() where slug = 'league-b') and game_id = 8003;
  if found then raise exception 'ISOLATION FAIL: slots pick in league B'; end if;
  raise notice 'ok: no slots picks in league B (0 rows)';
exception when insufficient_privilege then raise notice 'ok: no slots picks in league B';
end $$;
-- not a commissioner of anything: update_league refused
do $$ begin
  perform public.update_league((select id from public.leagues where slug = 'league-b'), '{"name": "Mine now"}');
  raise exception 'ISOLATION FAIL: member renamed the league';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: a member can''t change league settings';
end $$;
reset role;

-- C member can't see B
select mltest.claims('30000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.picks p join public.leagues l on l.id = p.league_id where l.slug = 'league-b') = 0,
                 'C member: B''s picks are invisible');
select mltest.ok((select count(*) from public.teams t join public.leagues l on l.id = t.league_id where l.slug = 'league-b') = 0,
                 'C member: B''s teams are invisible');
reset role;

-- league 1's commissioner, a plain member of B: no commissioner powers there
select mltest.claims('10000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.ok((select count(*) from public.picks p join public.leagues l on l.id = p.league_id
                   where l.slug = 'league-b' and p.game_id = 8003) = 0,
                 'league-1 commissioner (a B member): B''s hidden picks stay hidden');
select mltest.ok(mltest.rows($q$update public.picks set pick = 'Eford' where game_id = 8003 and league_id = (select id from public.leagues where slug = 'league-b')$q$) = 0, 'league-1 commissioner can''t change B picks');
select mltest.ok((select count(*) from public.picks p where p.league_id = (select id from public.leagues where slug = 'league-c')) = 0,
                 'league-1 commissioner can''t see C at all');
-- still the commissioner at home: can see and fix league 1's hidden picks
select mltest.ok((select count(*) from public.picks where game_id = 8003 and league_id = 1) = 2, 'league-1 commissioner sees league 1 hidden picks');
select mltest.ok(mltest.rows($q$update public.picks set pick = 'Fwood' where game_id = 8003 and team_id = 9002$q$) = 1,
                 'league-1 commissioner can still fix a league 1 pick');
reset role;

-- B's commissioner: runs B, nothing else
select mltest.claims('20000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.ok((select count(*) from public.picks p join public.leagues l on l.id = p.league_id where l.slug = 'league-b' and p.game_id = 8003) = 0,
                 'B commissioner: B''s open picks are hidden from the commissioner too (leagues 2+)');
select mltest.ok(public.league_set_pick((select team_id from public.teams where team_name = 'B Member Team'), 8003, 'Eford'),
                 'B commissioner fixes a B pick with league_set_pick');
do $$ begin
  perform public.league_set_pick(9002, 8003, 'Eford');
  raise exception 'ISOLATION FAIL: B commissioner set a league 1 pick';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: B commissioner can''t set a league 1 pick (%)', sqlerrm;
end $$;
do $$ begin
  perform public.league_set_pick((select team_id from public.teams where team_name = 'C Member Team'), 8003, 'Eford');
  raise exception 'ISOLATION FAIL: B commissioner set a C pick';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: B commissioner can''t set a C pick';
end $$;
select mltest.ok(mltest.rows($q$update public.picks set pick = 'Aville' where league_id = 1$q$) = 0,
                 'B commissioner can''t touch league 1 picks');
select mltest.ok(not public.is_commissioner(), 'B commissioner is not a league-1 commissioner');
select mltest.ok((public.update_league((select id from public.leagues where slug = 'league-b'),
                   '{"name": "League B!", "rules": {"hand": {"buy_in": 20}, "notes": "loser buys wings"},
                     "settings": {"features": {"casino": true, "slots": true}, "max_members": 20}}') -> 'settings' -> 'features') = '{}'::jsonb,
                 'commissioner edits rules and settings, but can''t switch on league-1 features');
select mltest.ok(not public.league_feature((select id from public.leagues where slug = 'league-b'), 'slots'), 'features still off');
do $$ begin
  insert into public.playoffs (team_id, season, seed, source)
  values ((select team_id from public.my_leagues() where slug = 'league-b'), 2026, 2, 'commissioner');
  raise exception 'ISOLATION FAIL: B wrote playoff seeds';
exception when insufficient_privilege then raise notice 'ok: playoffs are off in B';
end $$;
reset role;

-- playoffs: league 1's seeds don't lock B teams out of bowl-season picks; league 1 teams outside the field still are
select mltest.ok(not public.playoff_pick_blocked((select team_id from public.teams where team_name = 'B Member Team'), 8004),
                 'B team not blocked from a week-16 pick by league 1''s seeds');
select mltest.ok(public.playoff_pick_blocked(9002, 8004), 'league 1 non-seed still blocked (unchanged)');

-- a members-only league 1 (if the operator ever flips it) disappears for outsiders
update public.leagues set public_read = false where id = 1;
select mltest.claims(null);
set role anon;
select mltest.ok((select count(*) from public.teams) = 0 and (select count(*) from public.picks) = 0,
                 'members-only league 1: anon sees nothing');
reset role;
select mltest.claims('30000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.picks where league_id = 1) = 0 and (select count(*) from public.teams where league_id = 1) = 0,
                 'members-only league 1: a C member sees none of it');
reset role;
select mltest.claims('10000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.teams where league_id = 1) = 4, 'members-only league 1: its own members still see it');
reset role;

reset role;
select mltest.ok((select pick from public.picks where game_id = 8003
                   and team_id = (select team_id from public.teams where team_name = 'B Member Team')) = 'Eford',
                 'league_set_pick landed');

\echo ALL ISOLATION CHECKS PASSED
rollback;
