-- Board JSON for the ATS mobile check (tools/bowlmania/e2e/ats-mobile.sh). Real bowlmania_board()
-- output from the real migrations on the throwaway Postgres (tools/bowlmania/run.sh <this file>).
-- Prints one line per board: "BOARD <name> <json>".
--   1 Frisco Football Classic, Buffalo @ North Texas -11.5, kicks in 3 days: line NOT final
--   2 Famous Idaho Potato Bowl, Western Michigan @ Texas State -3.5, kicks in 3 hours: line LOCKED
--   3 Gasparilla Bowl, Cincinnati @ Alabama -6.5, final 17-20: Cincinnati covered (L took Alabama)
--   4 Liberty Bowl, matchup TBD
--   5 Duke's Mayo Bowl, Illinois -6.5 @ North Carolina, under way (L2's pick revealed)
--   9 a CFP quarterfinal (playoff strip)
create or replace function pg_temp.ct(i interval) returns timestamp language sql as $$
  select date_trunc('minute', (now() at time zone 'America/Chicago') + i) $$;
insert into public.all_games ("GameId", cfb_season, week, "Start (CT)", "Away", "Home", "AwayPts", "HomePts", "Status", line) values
  (9301, 2026, 17, pg_temp.ct('3 days'),   'Buffalo', 'North Texas', null, null, 'scheduled', -11.5),
  (9302, 2026, 17, pg_temp.ct('3 hours'),  'Western Michigan', 'Texas State', null, null, 'scheduled', -3.5),
  (9303, 2026, 16, pg_temp.ct('-1 day'),   'Cincinnati', 'Alabama', 17, 20, 'final', -6.5),
  (9305, 2026, 17, pg_temp.ct('-1 hour'),  'Illinois', 'North Carolina', 14, 10, 'in_progress', 6.5),
  (9309, 2026, 18, pg_temp.ct('5 days'),   'Indiana', 'BYU', null, null, 'scheduled', -1.5);
insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home) values
  (9301, 2026, 'Frisco Football Classic', 'bowl', pg_temp.ct('3 days'), 'Buffalo', 'North Texas'),
  (9302, 2026, 'Famous Idaho Potato Bowl', 'bowl', pg_temp.ct('3 hours'), 'Western Michigan', 'Texas State'),
  (9303, 2026, 'Union Home Mortgage Gasparilla Bowl', 'bowl', pg_temp.ct('-1 day'), 'Cincinnati', 'Alabama'),
  (9304, 2026, 'AutoZone Liberty Bowl', 'bowl', pg_temp.ct('20 days'), null, null),
  (9305, 2026, 'Duke''s Mayo Bowl', 'bowl', pg_temp.ct('-1 hour'), 'Illinois', 'North Carolina'),
  (9309, 2026, 'College Football Playoff Quarterfinal at the Chick-fil-A Peach Bowl', 'cfp', pg_temp.ct('5 days'), 'Indiana', 'BYU');
select public.bowlmania_lock_lines();
insert into public.casino_wallets (user_id, balance) values
  ('11111111-1111-1111-1111-111111111111', 5000), ('44444444-4444-4444-4444-444444444444', 7000);
-- Both join; their past picks are staged as postgres (the RPC would refuse after kickoff).
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.bowlmania_join(true);
select public.bowlmania_pick(9301, 'North Texas');   -- open game: hidden from L
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.bowlmania_join(true);
reset role;
insert into public.bowlmania_picks (season, team_id, game_id, pick) values
  (2026, 1, 9303, 'Alabama'), (2026, 4, 9303, 'Cincinnati'), (2026, 4, 9305, 'Illinois');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select 'BOARD entered ' || public.bowlmania_board()::text;
select public.bowlmania_pick(9301, 'Buffalo');
select 'BOARD picked ' || public.bowlmania_board()::text;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select 'BOARD joinable ' || public.bowlmania_board()::text;
reset role;
