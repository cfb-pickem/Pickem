-- Multi-league proof, run by tools/leagues/test_isolation.sh against a LOCAL database that has the production
-- schema and none of the league migrations yet. Everything happens in one transaction that is rolled back.
--
--   1. seed a made-up league 1 (four teams, picks on a locked week and an open week, playoff seeds)
--   2. snapshot what anon, a member and the commissioner can see and what league 1's functions return
--   3. apply the six league migrations
--   4. snapshot again: must be identical (zero behavior change), and the casino wallet opened before is intact
--   5. bot protection on league creation (service-only RPC, confirmed email, no anonymous sessions, kill switch,
--      per-account and site-wide limits), then two made-up leagues B and C through the real RPCs
--   6. snapshot league 1 again: still identical (their rows don't leak into league 1's lists or race)
--   7. isolation asserts: B can't see C (or a members-only league 1), outsiders can't claim or pick for a
--      team, a league-1 commissioner has no powers in B, B's commissioner has none in league 1 ...
--   8. per league: playoff seeds, the race, the slots jackpot meter, casino wallets, the Lord, the leaderboard
--   9. league 1 private (the turn-on step): anon and non-members get nothing, members keep everything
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
  select set_config('request.jwt.claims', case when u is null then '{"role":"anon"}' else json_build_object('sub', u, 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(u::text, ''), true),
         set_config('request.headers', '', true);
$$;
grant execute on function mltest.claims(uuid) to anon, authenticated;
-- the x-league-id header the site sends (null = no header = league 1)
create function mltest.league(l bigint) returns void language sql as $$
  select set_config('request.headers', case when l is null then '' else json_build_object('x-league-id', l::text)::text end, true);
$$;
grant execute on function mltest.league(bigint) to anon, authenticated;
create function mltest.lid(p_slug text) returns bigint language plpgsql stable security definer as $$
begin
  return (select id from public.leagues where slug = p_slug);
end $$;
grant execute on function mltest.lid(text) to anon, authenticated;
-- true when q raises an error whose SQLSTATE is in states
create function mltest.raises(q text, states text[]) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when others then
  if sqlstate = any (states) then return true; end if;
  raise notice 'unexpected error %: %', sqlstate, sqlerrm;
  return false;
end $$;
grant execute on function mltest.raises(text, text[]) to anon, authenticated;

-- ---- 1. league 1 fixture ---------------------------------------------------------------------------------------
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) select id::uuid, instance_id::uuid, aud, role, email, now() from (values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'commish@example.test'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'member2@example.test'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'member3@example.test'),
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bot@example.test'),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bcommish@example.test'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bmember@example.test'),
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ccommish@example.test'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cmember@example.test'))
  v(id, instance_id, aud, role, email);
-- a signup that never confirmed its email, and an anonymous session: neither may start a league
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, is_anonymous) values
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'unconfirmed@example.test', null, false),
  ('40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, true);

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
insert into public.slots_jackpot (id, pulls_since_pop) values (1, 7) on conflict do nothing;   -- production has its row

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

-- a league-1 member opens their casino wallet before the migrations (it must survive the key change)
select mltest.claims('10000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((public.casino_enter() ->> 'balance')::bigint = 10000, 'league-1 member opens a casino wallet (before)');
reset role;

set constraints all immediate;  -- fire the casino's deferred triggers, as a commit would

-- ---- 3. the migrations -----------------------------------------------------------------------------------------
\i :migdir/20261213000000_leagues.sql
\i :migdir/20261213000100_leagues_rls.sql
\i :migdir/20261213000200_leagues_rpcs.sql
\i :migdir/20261213000300_leagues_scope_current.sql
\i :migdir/20261213000400_leagues_per_league_keys.sql
\i :migdir/20261213000500_leagues_scoped_role.sql

-- ---- 4. same view of league 1 ---------------------------------------------------------------------------------
select set_config('mltest.stage', 'after', false);
:snap_roles

select mltest.ok((select count(*) from mltest.snap a join mltest.snap b on a.label = b.label
                   where a.stage = 'before' and b.stage = 'after' and a.body = b.body) = 3,
                 'league 1 reads, progress, submissions, race and permissions are identical after the migrations');
select mltest.ok((select count(*) from public.teams where league_id <> 1) = 0
                 and (select count(*) from public.picks where league_id <> 1) = 0
                 and (select count(*) from public.casino_wallets where league_id <> 1) = 0, 'every existing row is league 1');
select mltest.ok((select public_read from public.leagues where id = 1)
                 and (select commissioner_user_id from public.leagues where id = 1) = '10000000-0000-0000-0000-000000000001',
                 'league 1 is still public (until turn-on) and its commissioner came from the teams table');
select mltest.ok(not exists (select 1 from public.league_unscoped()), 'every league table and function is per league (league_unscoped() is empty)');
select mltest.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                              where n.nspname = 'public' and p.prosecdef and p.proowner <> 'league_scoped'::regrole
                                and (p.proname ~ '^(casino|bj|slots|playoff)_' or p.proname = '_po_apply')
                                and p.proname not in ('playoff_pick_blocked')),
                 'every casino / blackjack / slots / playoff SECURITY DEFINER function runs as league_scoped');
select mltest.ok(pg_get_userbyid((select proowner from pg_proc where oid = 'public.casino_enter()'::regprocedure)) = 'league_scoped'
                 and pg_get_userbyid((select proowner from pg_proc where oid = 'public.playoff_compute(integer,boolean,timestamptz)'::regprocedure)) = 'league_scoped'
                 and pg_get_userbyid((select proowner from pg_proc where oid = 'public.owns_team(bigint)'::regprocedure)) = 'postgres',
                 'casino_enter and playoff_compute are scoped; owns_team stays cross-league');
select mltest.claims('10000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((public.casino_status() ->> 'balance')::bigint = 10000, 'league-1 wallet intact after the migrations');
select mltest.ok(mltest.raises($q$select mltest.league(0); select public.current_league()$q$, array['22023'])
                 and mltest.raises($q$select set_config('request.headers', '{"x-league-id":"1 or 1=1"}', true); select public.current_league()$q$, array['22023']),
                 'a junk league header is an error');
select mltest.league(null);
reset role;

-- ---- 5. leagues B and C ----------------------------------------------------------------------------------------
-- creating a league is service-role only (the create-league edge function checks Turnstile, then calls it)
select mltest.claims('20000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.ok(mltest.raises($q$select public.create_league_for(auth.uid(), 'League B', 'league-b', 'B Commish Team')$q$, array['42501']),
                 'a signed-in user can''t call create_league_for directly (Turnstile can''t be skipped)');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
-- kill switch off: only league 1's commissioner
select mltest.ok(mltest.raises($q$select public.create_league_for('20000000-0000-0000-0000-000000000001', 'League B', 'league-b', 'B Commish Team')$q$, array['P0001']),
                 'self-serve off: a stranger can''t start a league');
update public.site_flags set enabled = true where name = 'leagues_self_serve';  -- turn_on.sql
select mltest.ok(mltest.raises($q$select public.create_league_for('40000000-0000-0000-0000-000000000001', 'Bot League', 'bot-league', 'Bots')$q$, array['P0001']),
                 'unconfirmed email: refused');
select mltest.ok(mltest.raises($q$select public.create_league_for('40000000-0000-0000-0000-000000000002', 'Bot League', 'bot-league', 'Bots')$q$, array['P0001']),
                 'anonymous session: refused');
select mltest.ok(mltest.raises($q$select public.create_league_for('99999999-0000-0000-0000-000000000000', 'Bot League', 'bot-league', 'Bots')$q$, array['P0001']),
                 'no such account: refused');
select mltest.ok((public.create_league_for('20000000-0000-0000-0000-000000000001', 'League B', 'league-b', 'B Commish Team') ->> 'slug') = 'league-b', 'B created');
select mltest.ok(mltest.raises($q$select public.create_league_for('20000000-0000-0000-0000-000000000001', 'League B2', 'league-b2', 'B Again')$q$, array['P0001']),
                 'rate limit: one new league a day per account');
savepoint limits;
update public.leagues set created_at = now() - interval '3 days' where slug = 'league-b';
insert into public.leagues (slug, name, commissioner_user_id, created_at)
values ('old-one', 'Old One', '20000000-0000-0000-0000-000000000001', now() - interval '9 days'),
       ('old-two', 'Old Two', '20000000-0000-0000-0000-000000000001', now() - interval '8 days');
select mltest.ok(mltest.raises($q$select public.create_league_for('20000000-0000-0000-0000-000000000001', 'League B4', 'league-b4', 'B Again')$q$, array['P0001']),
                 'rate limit: 3 leagues per account');
rollback to savepoint limits;
savepoint limits;
insert into public.leagues (slug, name, created_at) select 'filler-' || i, 'Filler ' || i, now() from generate_series(1, 20) i;
select mltest.ok(mltest.raises($q$select public.create_league_for('30000000-0000-0000-0000-000000000001', 'League C', 'league-c', 'C Commish Team')$q$, array['P0001']),
                 'rate limit: 20 new leagues a day site-wide');
rollback to savepoint limits;
select mltest.ok((public.create_league_for('30000000-0000-0000-0000-000000000001', 'League C', 'league-c', 'C Commish Team') ->> 'slug') = 'league-c', 'C created');
select set_config('request.jwt.claims', '', true);
select mltest.ok((select settings -> 'features' from public.leagues where slug = 'league-b')
                 = '{"claim_teams": false, "slots": true, "playoffs": true, "blackjack": true, "casino": true, "picky_player": false}'::jsonb
                 and not (select public_read from public.leagues where slug = 'league-b'),
                 'a new league is private and has league 1''s games: slots, blackjack, playoffs, casino');
select mltest.ok(mltest.raises($q$update public.leagues set public_read = true where slug = 'league-b'$q$, array['23514']),
                 'no league but league 1 can ever be public (constraint)');

select mltest.claims('20000000-0000-0000-0000-000000000001');
set role authenticated;
insert into mltest.codes values ('b', public.create_league_invite(mltest.lid('league-b'), 5, 7));
select mltest.ok(mltest.raises($q$select public.update_league(mltest.lid('league-b'), '{"public_read": true}')$q$, array['P0001']),
                 'a commissioner can''t make their league public');
reset role;

select mltest.claims('30000000-0000-0000-0000-000000000001');
set role authenticated;
insert into mltest.codes values ('c', public.create_league_invite(mltest.lid('league-c'), 5, 7));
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
-- league 1's commissioner and a league-1 member also play in B, as plain members
select mltest.claims('10000000-0000-0000-0000-000000000001');
set role authenticated;
select public.join_league((select code from mltest.codes where k = 'b'), 'Alpha In B');
select mltest.ok((select count(*) from public.my_leagues()) = 2, 'my_leagues: league 1 and B');
reset role;
select mltest.claims('10000000-0000-0000-0000-000000000002');
set role authenticated;
select public.join_league((select code from mltest.codes where k = 'b'), 'Bravo In B');
reset role;
select mltest.ok((select count(*) from public.teams where user_id = '10000000-0000-0000-0000-000000000002') = 2
                 and (select count(*) from public.teams where league_id = mltest.lid('league-b') and user_id is null) = 0,
                 'teams.user_id is per league: one team in league 1 and one in B for the same person');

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
-- from a league-1 page (no header) a B pick is refused: writes go to the request's league only
select mltest.ok(mltest.raises($q$insert into public.picks (team_id, week, game_id, pick)
                   select team_id, 14, 8003, 'Fwood' from public.teams where team_name = 'B Member Team'$q$, array['42501']),
                 'a write into league B from a league-1 request is refused');
select mltest.league(mltest.lid('league-b'));
-- league_id sent by the client is ignored: the trigger files it under the team's league
insert into public.picks (team_id, week, game_id, pick, league_id)
  select team_id, 14, 8003, 'Fwood', 1 from public.teams where team_name = 'B Member Team';
reset role;
-- week 5 is locked, so the fixture writes those as the service would
insert into public.picks (team_id, week, game_id, pick)
select t.team_id, 5, 8001, 'Aville' from public.teams t where t.league_id in (mltest.lid('league-b'), mltest.lid('league-c'));
select mltest.claims('30000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.league(mltest.lid('league-c'));
insert into public.picks (team_id, week, game_id, pick)
  select team_id, 14, 8003, 'Eford' from public.teams where team_name = 'C Member Team';
reset role;

select mltest.ok((select count(*) from public.picks p join public.teams t using (team_id)
                   where p.league_id <> t.league_id) = 0, 'every pick is filed under its team''s league');
select mltest.ok((select league_id from public.picks where game_id = 8003 and pick = 'Fwood'
                   and team_id = (select team_id from public.teams where team_name = 'B Member Team'))
                 = mltest.lid('league-b'), 'a spoofed league_id is overwritten');

-- ---- 6. league 1 unchanged with B and C in the tables ------------------------------------------------------------
select set_config('mltest.stage', 'withbc', false);
:snap_roles
select mltest.ok((select a.body = b.body from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'anon' and b.label = 'anon'),
                 'anon sees exactly the same league 1 with B and C present');
select mltest.ok((select (a.body - 'teams' - 'picks') = (b.body - 'teams' - 'picks') from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'member' and b.label = 'member'),
                 'a league-1 member (also in B): progress, submissions, race, seeds, permissions unchanged');
select mltest.ok((select (a.body - 'teams' - 'picks') = (b.body - 'teams' - 'picks') from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'commish' and b.label = 'commish'),
                 'league 1 commissioner: progress, submissions, race, seeds, permissions unchanged');
select mltest.ok((select (b.body -> 'teams') @> (a.body -> 'teams') from mltest.snap a, mltest.snap b
                   where a.stage = 'before' and b.stage = 'withbc' and a.label = 'commish' and b.label = 'commish'),
                 'league 1 commissioner still sees every league 1 team (plus B, where they play)');

-- ---- 7. isolation ---------------------------------------------------------------------------------------------
select mltest.claims(null);
set role anon;
select mltest.ok((select count(*) from public.teams where league_id <> 1) = 0, 'anon: no B/C teams');
select mltest.ok((select count(*) from public.picks where league_id <> 1) = 0, 'anon: no B/C picks');
select mltest.ok((select count(*) from public.leagues) = 1, 'anon: only the public league is listed');
select mltest.ok((select count(*) from public.league_pick_progress(mltest.lid('league-c'), 2026, 14)) = 0,
                 'anon: league_pick_progress of a private league is empty');
select mltest.ok(mltest.raises($q$select mltest.league(mltest.lid('league-b')); select public.pick_progress(2026, 14)$q$, array['42501']),
                 'anon asking for league B by header: refused');
select mltest.league(null);
reset role;

select mltest.claims('20000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.teams where league_id = mltest.lid('league-c')) = 0, 'B member: C''s teams are invisible');
select mltest.ok((select count(*) from public.picks where league_id = mltest.lid('league-c')) = 0,
                 'B member: C''s picks are invisible, revealed or not');
select mltest.ok((select count(*) from public.leagues where slug = 'league-c') = 0, 'B member: C isn''t even listed');
select mltest.ok((select count(*) from public.league_members where league_id = mltest.lid('league-c')) = 0,
                 'B member: C''s member list is invisible');
select mltest.ok((select count(*) from public.league_submission_status(mltest.lid('league-c'), 2026, 5)) = 0,
                 'B member: C''s submission list is empty');
select mltest.ok(mltest.raises($q$select mltest.league(mltest.lid('league-c')); select public.casino_status()$q$, array['42501']),
                 'B member: asking for league C''s casino by header is refused');
select mltest.league(null);
select mltest.ok((select count(*) from public.picks where league_id = mltest.lid('league-b') and game_id = 8001) = 4,
                 'B member: B''s revealed picks are visible');
select mltest.ok((select count(*) from public.picks where league_id = mltest.lid('league-b') and game_id = 8003) = 1,
                 'B member: only their own open pick in B (others stay hidden)');
select mltest.ok((select count(*) from public.league_invites) = 0, 'B member: invite codes are commissioner-only');
select mltest.ok(mltest.rows($q$update public.teams set user_id = auth.uid() where team_name = 'C Member Team'$q$) = 0,
                 'B member: can''t claim a C team');
do $$ begin
  insert into public.picks (team_id, week, game_id, pick) values ((select team_id from public.teams where team_name = 'Bravo Bears'), 14, 8003, 'Eford');
  raise exception 'ISOLATION FAIL: B member picked for a league 1 team';
exception when insufficient_privilege or unique_violation then raise notice 'ok: B member can''t pick for a league 1 team';
end $$;
do $$ begin
  perform public.update_league(mltest.lid('league-b'), '{"name": "Mine now"}');
  raise exception 'ISOLATION FAIL: member renamed the league';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: a member can''t change league settings';
end $$;
reset role;

select mltest.claims('30000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.picks where league_id = mltest.lid('league-b')) = 0, 'C member: B''s picks are invisible');
select mltest.ok((select count(*) from public.teams where league_id = mltest.lid('league-b')) = 0, 'C member: B''s teams are invisible');
reset role;

-- league 1's commissioner, a plain member of B: no commissioner powers there
select mltest.claims('10000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.league(mltest.lid('league-b'));
select mltest.ok(not public.is_commissioner(), 'league-1 commissioner is not a commissioner in B');
select mltest.ok((select count(*) from public.picks where league_id = mltest.lid('league-b') and game_id = 8003) = 0,
                 'league-1 commissioner (a B member): B''s hidden picks stay hidden');
select mltest.ok(mltest.rows($q$update public.picks set pick = 'Eford' where game_id = 8003 and league_id = mltest.lid('league-b') and team_id <> (select team_id from public.teams where team_name = 'Alpha In B')$q$) = 0,
                 'league-1 commissioner can''t change B picks');
select mltest.league(null);
select mltest.ok((select count(*) from public.picks p where p.league_id = mltest.lid('league-c')) = 0,
                 'league-1 commissioner can''t see C at all');
select mltest.ok((select count(*) from public.picks where game_id = 8003 and league_id = 1) = 2, 'league-1 commissioner sees league 1 hidden picks (unchanged)');
select mltest.ok(mltest.rows($q$update public.picks set pick = 'Fwood' where game_id = 8003 and team_id = 9002$q$) = 1,
                 'league-1 commissioner can still fix a league 1 pick');
reset role;

-- B's commissioner: runs B, nothing else
select mltest.claims('20000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.league(mltest.lid('league-b'));
select mltest.ok(public.is_commissioner(), 'B commissioner is the commissioner in B');
select mltest.ok((select count(*) from public.picks where league_id = mltest.lid('league-b') and game_id = 8003) = 0,
                 'B commissioner: B''s open picks are hidden from the commissioner too');
select mltest.ok(public.league_set_pick((select team_id from public.teams where team_name = 'B Member Team'), 8003, 'Eford'),
                 'B commissioner fixes a B pick with league_set_pick');
do $$ begin
  perform public.league_set_pick(9002, 8003, 'Eford');
  raise exception 'ISOLATION FAIL: B commissioner set a league 1 pick';
exception when sqlstate 'P0001' then
  if sqlerrm like 'ISOLATION FAIL%' then raise; end if;
  raise notice 'ok: B commissioner can''t set a league 1 pick (%)', sqlerrm;
end $$;
select mltest.ok(mltest.rows($q$update public.picks set pick = 'Aville' where league_id = 1$q$) = 0,
                 'B commissioner can''t touch league 1 picks');
select mltest.ok(mltest.raises($q$insert into public.reveal_overrides (cfb_season, week, reveal_at, league_id) values (2026, 14, now(), 1)$q$, array['42501']),
                 'B commissioner can''t write league 1''s reveal override');
select mltest.league(null);
select mltest.ok(not public.is_commissioner(), 'B commissioner is not a league-1 commissioner');
select mltest.league(mltest.lid('league-b'));
select mltest.ok((public.update_league(mltest.lid('league-b'),
                   '{"name": "League B!", "rules": {"hand": {"buy_in": 20}, "notes": "loser buys wings"},
                     "settings": {"features": {"casino": false}, "max_members": 20}}') -> 'settings' -> 'features' ->> 'casino') = 'true',
                 'commissioner edits rules and settings, but features stay as they are');
reset role;

-- ---- 8. per league: playoffs, the race, slots, casino -------------------------------------------------------------
-- B's commissioner seeds B: seed 1 in the same season as league 1's seed 1 (the old key allowed one per season)
select mltest.claims('20000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.league(mltest.lid('league-b'));
insert into public.playoffs (team_id, season, seed, source)
select (select team_id from public.teams where team_name = 'B Member Team'), cfb_season, 1, 'commissioner'
  from public.all_games where "GameId" = 8004;
select mltest.ok((select count(*) from public.playoffs where league_id = mltest.lid('league-b')) = 1, 'B has its own seed 1');
select mltest.ok(mltest.raises($q$insert into public.playoffs (team_id, season, seed, source)
                   select 9002, cfb_season, 2, 'commissioner' from public.all_games where "GameId" = 8004$q$, array['42501']),
                 'B commissioner can''t seed a league 1 team');
-- the race in B ranks B's teams only
select mltest.ok((select bool_and((x ->> 'team_id')::bigint in (select team_id from public.teams where league_id = mltest.lid('league-b')))
                    and count(*) = 4
                    from jsonb_array_elements(public.playoff_compute((select cfb_season from public.all_games where "GameId" = 8001), false) -> 'standings') x),
                 'playoff_compute in B: B''s four teams, nobody else');
select mltest.ok(public.playoff_pick_blocked((select team_id from public.teams where team_name = 'Alpha In B'), 8004)
                 and not public.playoff_pick_blocked((select team_id from public.teams where team_name = 'B Member Team'), 8004),
                 'B''s field decides who picks playoff games in B');
reset role;
select mltest.ok((select count(*) from public.playoffs where league_id = 1) = 1
                 and (select team_id from public.playoffs where league_id = 1) = 9003, 'league 1''s seeds untouched');

-- slots: a slots pick in B moves B's jackpot meter, not league 1's
select mltest.ok((select count(*) from public.slots_jackpot) = 3, 'a jackpot meter per league (1, B, C)');
select set_config('mltest.meter1', (select pulls_since_pop::text from public.slots_jackpot where league_id = 1), false);
select mltest.claims('20000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.league(mltest.lid('league-b'));
update public.picks set pick = null, by_slots = true
 where team_id = (select team_id from public.teams where team_name = 'B Member Team') and game_id = 8003;
reset role;
select mltest.ok((select pulls_since_pop from public.slots_jackpot where league_id = mltest.lid('league-b')) = 1
                 and (select pulls_since_pop::text from public.slots_jackpot where league_id = 1) = current_setting('mltest.meter1'),
                 'B''s slots pull counts on B''s meter only');

-- casino: the same person has a wallet per league
select mltest.claims('10000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.league(mltest.lid('league-b'));
select mltest.ok((public.casino_enter() ->> 'first_visit')::boolean, 'B: a first visit, a new wallet');
select mltest.ok((public.casino_status() ->> 'balance')::bigint = 10000, 'B: welcome gift in B''s wallet');
select mltest.ok((public.casino_status() ->> 'name') = 'Bravo In B', 'B: the casino knows them by their B team');
reset role;
select set_config('app.league', mltest.lid('league-b')::text, true);
select public.casino_apply('10000000-0000-0000-0000-000000000002', 'test', 1000000, null);   -- B only: crowns a Lord in B
select set_config('app.league', '', true);
select mltest.ok((select count(*) from public.casino_wallets where user_id = '10000000-0000-0000-0000-000000000002') = 2,
                 'two wallets, one per league');
select mltest.ok((select balance from public.casino_wallets where user_id = '10000000-0000-0000-0000-000000000002' and league_id = 1) = 10000
                 and (select balance from public.casino_wallets where user_id = '10000000-0000-0000-0000-000000000002' and league_id = mltest.lid('league-b')) = 1010000,
                 'winnings in B stay in B');
select mltest.ok((select count(*) from public.casino_lord where league_id = mltest.lid('league-b') and active) = 1
                 and (select count(*) from public.casino_lord where league_id = 1) = 0, 'B crowned its own Lord; league 1 has none');
select mltest.claims('10000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((public.casino_status() ->> 'balance')::bigint = 10000 and (public.casino_status() -> 'lord') is not distinct from (public.casino_status() -> 'lord'),
                 'league 1 page: the league-1 wallet');
select mltest.ok(coalesce(public.casino_status() -> 'lord' ->> 'name', '') <> 'Bravo In B', 'league 1 page: B''s Lord isn''t league 1''s Lord');
select mltest.ok(public.casino_leaderboard()::text not like '%Bravo In B%', 'league 1 leaderboard: no B wallets');
select mltest.league(mltest.lid('league-b'));
select mltest.ok(public.casino_leaderboard()::text like '%Bravo In B%' and public.casino_leaderboard()::text not like '%Bravo Bears%',
                 'B leaderboard: B''s wallets only');
reset role;
select mltest.claims('20000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.casino_wallets) = 0, 'B member: someone else''s wallets are unreadable (as before)');
reset role;

-- cron runs every league
select mltest.ok((select count(*) from (select public.for_each_league('select public.resolve_slot_picks()')) x) = 1
                 and current_setting('app.league', true) = '', 'for_each_league runs the slots job for every league and resets');
select mltest.claims('20000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok(mltest.raises($q$select public.for_each_league('select 1')$q$, array['42501'])
                 and mltest.raises($q$select public.league_rescope()$q$, array['42501']),
                 'clients can''t run the per-league loop or rescope');
reset role;

-- ---- 9. league 1 private (turn_on.sql) ------------------------------------------------------------------------
\i :here/turn_on.sql
select mltest.ok(not (select public_read from public.leagues where id = 1), 'turn_on.sql: league 1 is members-only');
-- a stranger who signs up can't make themselves a league-1 member any more (claim or create a team)
select mltest.claims('40000000-0000-0000-0000-000000000001');
set role authenticated;
select mltest.ok(mltest.rows($q$update public.teams set user_id = auth.uid() where team_id = 9004$q$) = 0,
                 'members-only league 1: a stranger can''t claim its unclaimed team');
select mltest.ok(mltest.raises($q$insert into public.teams (team_name, user_id) values ('Gate Crashers', auth.uid())$q$, array['42501']),
                 'members-only league 1: a stranger can''t create a team in it');
reset role;
-- its commissioner invites people instead
select mltest.claims('10000000-0000-0000-0000-000000000001');
set role authenticated;
insert into mltest.codes values ('one', public.create_league_invite(1, 5, 7));
reset role;
select mltest.claims('40000000-0000-0000-0000-000000000001');
set role authenticated;
select public.join_league((select code from mltest.codes where k = 'one'), 'Invited Iguanas') as joined \gset
select mltest.ok((:'joined'::jsonb ->> 'league_id') = '1'
                 and (select count(*) from public.teams where league_id = 1) = 5,
                 'members-only league 1: join by the commissioner''s invite link, then see the league');
reset role;
select mltest.claims(null);
set role anon;
select mltest.ok((select count(*) from public.teams) = 0 and (select count(*) from public.picks) = 0
                 and (select count(*) from public.playoffs) = 0 and (select count(*) from public.blackjack_bankrolls) = 0,
                 'members-only league 1: anon sees no teams, picks, seeds or bankrolls');
select mltest.ok(mltest.raises($q$select public.casino_status()$q$, array['42501'])
                 and mltest.raises($q$select public.pick_progress(2026, 14)$q$, array['42501'])
                 and mltest.raises($q$select public.playoff_compute(2026, false)$q$, array['42501'])
                 and mltest.raises($q$select public.casino_leaderboard()$q$, array['42501']),
                 'members-only league 1: anon gets no casino, progress, race or leaderboard');
reset role;
select mltest.claims('30000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.picks where league_id = 1) = 0 and (select count(*) from public.teams where league_id = 1) = 0,
                 'members-only league 1: a C member sees none of it');
select mltest.ok(mltest.raises($q$select public.casino_leaderboard()$q$, array['42501']), 'members-only league 1: a C member gets no casino');
reset role;
select mltest.claims('10000000-0000-0000-0000-000000000002');
set role authenticated;
select mltest.ok((select count(*) from public.teams where league_id = 1) = 5, 'members-only league 1: its own members still see it');
select mltest.ok((public.casino_status() ->> 'balance')::bigint = 10000, 'members-only league 1: members keep their casino');
reset role;
select mltest.claims('10000000-0000-0000-0000-000000000009');
set role authenticated;
select mltest.ok((select count(*) from public.teams where league_id = 1) = 5 and (select count(*) from public.picks where league_id = 1 and game_id = 8001) = 3,
                 'members-only league 1: Picky''s bot account (its exhibition team) still reads it');
reset role;

reset role;
select mltest.ok((select pick from public.picks where game_id = 8003
                   and team_id = (select team_id from public.teams where team_name = 'B Member Team')) is null,
                 'league_set_pick landed, then the member switched to slots');

\echo ALL ISOLATION CHECKS PASSED
rollback;
