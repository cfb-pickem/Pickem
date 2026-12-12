-- tools/leagues/casino_fixture.sql: the cast from tools/casino/mirror.sql, written for the real production
-- schema (explicit columns), so tools/casino/sql/*.test.sql can run on prod schema + the league migrations.
-- Used by test_casino_sql.sh inside a rolled-back transaction. Made-up users only.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select u::uuid, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated', e, now() from (values
  ('11111111-1111-1111-1111-111111111111', 'loser@test'),
  ('22222222-2222-2222-2222-222222222222', 'playoff@test'),
  ('33333333-3333-3333-3333-333333333333', 'noteam@test'),
  ('44444444-4444-4444-4444-444444444444', 'loser2@test'),
  ('55555555-5555-5555-5555-555555555555', 'picky@test'),
  ('66666666-6666-6666-6666-666666666666', 'commish@test')) v(u, e);
insert into public.teams (team_id, team_name, user_id, is_exhibition, commissioner) values
  (1, 'Loser',   '11111111-1111-1111-1111-111111111111', false, false),
  (2, 'Seeded',  '22222222-2222-2222-2222-222222222222', false, false),
  (3, 'Picky',   '55555555-5555-5555-5555-555555555555', true,  false),
  (4, 'Loser 2', '44444444-4444-4444-4444-444444444444', false, false),
  (5, 'Commish', '66666666-6666-6666-6666-666666666666', false, true);
insert into public.all_games ("GameId", "Start (CT)") values (1, '2025-10-01 12:00'), (2, '2026-10-01 12:00');  -- cfb_season 2025, 2026 (generated)
insert into public.playoffs (season, team_id, seed, source) values (2025, 1, 1, 'commissioner'), (2026, 2, 1, 'auto'), (2026, 5, 2, 'auto');
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  select ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid, '00000000-0000-0000-0000-000000000000'::uuid,
         'authenticated', 'authenticated', 'loser' || n || '@test', now() from generate_series(7, 12) n;
insert into public.teams (team_id, team_name, user_id)
  select n, 'Loser ' || n, ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid from generate_series(7, 12) n;
create schema if not exists casino_test;
create or replace function casino_test.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(u::text, ''), false)
$$;
grant usage on schema casino_test to anon, authenticated;
grant execute on function casino_test.as_user(uuid) to anon, authenticated;
