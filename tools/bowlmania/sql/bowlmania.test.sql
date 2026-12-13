-- Bowl Mania: opt-in, locks, one pick per game, RLS reveal, ATS grading, tiebreaks.
-- (Line lock + sync: lines.test.sql.)
-- Run: tools/bowlmania/run.sh bowlmania
-- Cast (tools/casino/mirror.sql): L 1111 team 1 eliminated, L2 4444 team 4 eliminated,
-- P 2222 team 2 seeded, N 3333 no team, X 5555 Picky's exhibition team 3, C 6666 commissioner team 5.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.ct(i interval) returns timestamp language sql as $$
  select date_trunc('second', (now() at time zone 'America/Chicago') + i) $$;
-- Expect a refusal whose message starts with `msg`.
create or replace function pg_temp.refused(q text, msg text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FAIL: not refused: %', q;
exception when others then
  if sqlerrm like 'FAIL:%' or sqlerrm not like msg || '%' then raise exception 'FAIL: % -> % (wanted %)', q, sqlerrm, msg; end if;
end $$;
grant execute on function pg_temp.refused(text, text) to anon, authenticated;

-- Games: 9001 kicked off an hour ago (locked; Kennesaw State -3.5), 9002 in 3 days (North Texas
-- -11.5, line still open), 9003 a bowl whose matchup is TBD (not in all_games yet), 9004 final
-- yesterday (Alabama -6.5 won 20-17: did NOT cover, so Cincinnati wins ATS), 9005 a CFP game:
-- shown in the playoff strip, never picked or graded. Lines are the home team's number.
insert into public.all_games ("GameId", cfb_season, week, "Start (CT)", "Away", "Home", "AwayPts", "HomePts", "Status", line) values
  (9001, 2026, 16, pg_temp.ct('-1 hour'), 'Tulsa', 'Kennesaw State', null, null, null, -3.5),
  (9002, 2026, 16, pg_temp.ct('3 days'),  'Buffalo', 'North Texas', null, null, null, -11.5),
  (9004, 2026, 16, pg_temp.ct('-1 day'),  'Cincinnati', 'Alabama', 17, 20, 'final', -6.5);
insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home) values
  (9001, 2026, 'Salute to Veterans Bowl', 'bowl', (now() at time zone 'America/Chicago') - interval '1 hour', 'Tulsa', 'Kennesaw State'),
  (9002, 2026, 'Frisco Football Classic', 'bowl', (now() at time zone 'America/Chicago') + interval '3 days', 'Buffalo', 'North Texas'),
  (9003, 2026, 'Liberty Bowl', 'bowl', (now() at time zone 'America/Chicago') + interval '30 days', null, null),
  (9005, 2026, 'College Football Playoff First Round Game', 'cfp', (now() at time zone 'America/Chicago') + interval '2 days', 'Indiana', 'BYU'),
  (9004, 2026, 'Gasparilla Bowl', 'bowl', (now() at time zone 'America/Chicago') - interval '1 day', 'Cincinnati', 'Alabama');
-- The every-minute cron job freezes lines past noon-day-before: 9001 and 9004, not 9002.
select pg_temp.check(public.bowlmania_lock_lines() = 2, 'two lines frozen');
select pg_temp.check((select line from public.bowlmania_games where game_id = 9001) = -3.5
                     and (select line from public.bowlmania_games where game_id = 9004) = -6.5
                     and (select line from public.bowlmania_games where game_id = 9002) is null, 'frozen = all_games.line at the lock');

-- Casino wallets for the tiebreak.
insert into public.casino_wallets (user_id, balance) values
  ('11111111-1111-1111-1111-111111111111', 5000),
  ('44444444-4444-4444-4444-444444444444', 5000),
  ('22222222-2222-2222-2222-222222222222', 90000);

-- ---- opt-in only ----------------------------------------------------------------------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((select count(*) from public.bowlmania_entries) = 0, 'nobody is entered by default');
select pg_temp.check((public.bowlmania_status()->>'standing') = 'eliminated', 'L is eliminated');
select pg_temp.check(not (public.bowlmania_status()->>'entered')::boolean, 'L not entered');
select pg_temp.refused($$select public.bowlmania_pick(9002, 'Buffalo')$$, 'bowlmania: join Bowl Mania first');
select pg_temp.refused($$select public.bowlmania_join(false)$$, 'bowlmania: agree to the $30 buy-in first');
select pg_temp.check((public.bowlmania_join(true)->>'team_id')::bigint = 1, 'L joins as team 1');
select pg_temp.check((public.bowlmania_join(true)->>'ok')::boolean, 'joining twice is harmless');
select pg_temp.check((select count(*) from public.bowlmania_entries) = 1, 'one entry for L');

-- Not league members: no team, Picky's exhibition owner, signed out.
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.refused($$select public.bowlmania_join(true)$$, 'bowlmania: league members only');
select casino_test.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.refused($$select public.bowlmania_join(true)$$, 'bowlmania: league members only');
select casino_test.as_user(null);
select pg_temp.refused($$select public.bowlmania_join(true)$$, 'bowlmania: sign in first');
reset role;
set role anon;
select pg_temp.refused($$select public.bowlmania_join(true)$$, 'permission denied');
select pg_temp.refused($$select public.bowlmania_pick(9002, 'Buffalo')$$, 'permission denied');
reset role;

-- ---- picks: locks, validity, one per game --------------------------------------------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.bowlmania_pick(9002, 'Buffalo')->>'ok')::boolean, 'L picks Buffalo');
select pg_temp.check((public.bowlmania_pick(9002, 'North Texas')->>'pick') = 'North Texas', 'L changes to North Texas');
select pg_temp.check((select count(*) from public.bowlmania_picks where team_id = 1 and game_id = 9002) = 1, 'still one pick for the game');
select pg_temp.check((select pick from public.bowlmania_picks where team_id = 1 and game_id = 9002) = 'North Texas', 'the change stuck');
select pg_temp.refused($$select public.bowlmania_pick(9001, 'Tulsa')$$, 'bowlmania: this game is locked');
select pg_temp.refused($$select public.bowlmania_pick(9004, 'Alabama')$$, 'bowlmania: this game is locked');
select pg_temp.refused($$select public.bowlmania_pick(9003, 'Georgia')$$, 'bowlmania: matchup not set yet');
select pg_temp.refused($$select public.bowlmania_pick(9002, 'Georgia')$$, 'bowlmania: pick one of the two teams');
select pg_temp.refused($$select public.bowlmania_pick(12345, 'Georgia')$$, 'bowlmania: not a Bowl Mania game');
select pg_temp.refused($$select public.bowlmania_pick(9005, 'Indiana')$$, 'bowlmania: not a Bowl Mania game');
select pg_temp.check(jsonb_array_length(public.bowlmania_board()->'games') = 4, 'board: 4 bowls, CFP left out');
select pg_temp.check((public.bowlmania_board()->'playoff'->0->>'game_id')::int = 9005, 'board: CFP game in the playoff strip');
-- No writes around the RPCs.
select pg_temp.refused($$insert into public.bowlmania_picks (season, team_id, game_id, pick) values (2026, 1, 9001, 'Tulsa')$$, 'permission denied');
select pg_temp.refused($$update public.bowlmania_picks set pick = 'Buffalo'$$, 'permission denied');
select pg_temp.refused($$delete from public.bowlmania_picks$$, 'permission denied');
select pg_temp.refused($$insert into public.bowlmania_entries (season, team_id) values (2026, 4)$$, 'permission denied');
select pg_temp.refused($$update public.bowlmania_entries set final_balance = 99999999$$, 'permission denied');
select pg_temp.refused($$update public.bowlmania_games set void = true$$, 'permission denied');
select pg_temp.refused($$insert into public.bowlmania_paid (season, team_id, paid) values (2026, 1, true)$$, 'permission denied');
select pg_temp.refused($$select public.bowlmania_finalize()$$, 'permission denied');
select pg_temp.refused($$select public.bowlmania_lock_lines()$$, 'permission denied');
select pg_temp.refused($$update public.bowlmania_games set line = 1.5$$, 'permission denied');
-- No payment tracking on the site (Charlie, 2026-12-13): the paid toggle's RPC is closed.
select pg_temp.refused($$select public.bowlmania_set_paid(1, true)$$, 'permission denied');
select pg_temp.refused($$select public.bowlmania_set_void(9002, true)$$, 'bowlmania: commissioner only');
reset role;

-- The DB itself keeps one pick per game even for the owner.
do $$ begin
  insert into public.bowlmania_picks (season, team_id, game_id, pick) values (2026, 1, 9002, 'Buffalo');
  raise exception 'FAIL: second pick row for one game';
exception when unique_violation then null; end $$;

-- L had picked the two past games before they locked (staged as postgres: the RPC
-- would refuse now, which is the point).
insert into public.bowlmania_picks (season, team_id, game_id, pick) values (2026, 1, 9001, 'Tulsa'), (2026, 1, 9004, 'Alabama');

-- ---- reveal: hidden until kickoff --------------------------------------------------------
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.bowlmania_join(true);
select public.bowlmania_pick(9002, 'Buffalo');
-- L2 sees L's locked picks but not L's open one.
select pg_temp.check((select count(*) from public.bowlmania_picks where team_id = 1 and game_id = 9001) = 1, 'locked pick revealed (table)');
select pg_temp.check((select count(*) from public.bowlmania_picks where team_id = 1 and game_id = 9002) = 0, 'open pick hidden (table)');
select pg_temp.check((select count(*) from public.bowlmania_picks where team_id = 4) = 1, 'L2 sees own open pick');
select pg_temp.check((select e->'picks' ? '9001' and not (e->'picks' ? '9002')
                        from jsonb_array_elements(public.bowlmania_board()->'entries') e where (e->>'team_id')::int = 1),
                     'board: locked pick shown, open pick hidden');
select pg_temp.check((select e->'picks' ? '9002' from jsonb_array_elements(public.bowlmania_board()->'entries') e
                       where (e->>'team_id')::int = 4), 'board: my own open pick shown');
select pg_temp.check((select bool_and(not (e ? 'paid')) from jsonb_array_elements(public.bowlmania_board()->'entries') e),
                     'board: no paid flag at all');
select pg_temp.check((select count(*) from public.bowlmania_paid) = 0, 'nothing written to the paid table');
reset role;
set role anon;
select casino_test.as_user(null);
select pg_temp.check((select count(*) from public.bowlmania_picks where game_id = 9002) = 0, 'anon: open picks hidden');
select pg_temp.check((select count(*) from public.bowlmania_picks where game_id = 9001) = 1, 'anon: locked picks visible');
select pg_temp.check(jsonb_array_length(public.bowlmania_board()->'entries') = 2, 'anon can read the board');
reset role;

-- The commissioner (who can play too) does NOT see open picks early, and has no paid toggle.
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.check((select count(*) from public.bowlmania_picks where game_id = 9002) = 0, 'commissioner: open picks hidden');
select pg_temp.check((select e->'picks' ? '9001' and not (e->'picks' ? '9002')
                        from jsonb_array_elements(public.bowlmania_board()->'entries') e where (e->>'team_id')::int = 1),
                     'commissioner board: kicked-off picks only, like everyone');
select pg_temp.refused($$select public.bowlmania_set_paid(1, true)$$, 'permission denied');
reset role;

-- ---- lock/reveal = the main pool's functions, game by game ---------------------------------
select pg_temp.check(bool_and(x.locked = not coalesce(public.picks_open_for_game(x.game_id), false)
                              and x.revealed = coalesce(public.picks_revealed_for_game(x.game_id), false)),
                     'locked/revealed are picks_open_for_game / picks_revealed_for_game')
  from public.bowlmania_slate(2026) x;
select pg_temp.check((select locked and revealed from public.bowlmania_slate(2026) where game_id = 9001), '9001 kicked off: locked + revealed');
select pg_temp.check((select not locked and not revealed and pickable from public.bowlmania_slate(2026) where game_id = 9002), '9002: open, hidden');

-- ---- grading: against the frozen spread ---------------------------------------------------
-- 9004 Cincinnati 17 @ Alabama 20, Alabama -6.5: Alabama won by 3, Cincinnati covered. L picked
-- Alabama: 0-1. L2 joined late and missed 9001 and 9004: 0-1.
-- L: max = 0 + 9001 (picked, pending) + 9002 (picked) + 9003 (open) = 3.
-- L2: max = 0 + 9002 (picked) + 9003 (not kicked off) = 2; 9001 kicked off unpicked.
select pg_temp.check((select (e->>'wins')::int = 0 and (e->>'losses')::int = 1 and (e->>'max_wins')::int = 3
                       from jsonb_array_elements(public.bowlmania_board()->'entries') e where (e->>'team_id')::int = 1),
                     'L 0-1 (Alabama won but did not cover), max 3');
select pg_temp.check((select (e->>'wins')::int = 0 and (e->>'losses')::int = 1 and (e->>'max_wins')::int = 2
                       from jsonb_array_elements(public.bowlmania_board()->'entries') e where (e->>'team_id')::int = 4),
                     'L2 0-1, max 2 (9002 picked + 9003 still open)');
select pg_temp.check((public.bowlmania_board()->'totals'->>'remaining')::int = 3, '3 games remaining');
select pg_temp.check((select g->>'winner' from jsonb_array_elements(public.bowlmania_board()->'games') g
                       where (g->>'game_id')::int = 9004) = 'Cincinnati', 'ATS winner Cincinnati (+6.5)');
select pg_temp.check((select (g->>'line')::numeric = -6.5 and (g->>'line_locked')::boolean
                        from jsonb_array_elements(public.bowlmania_board()->'games') g where (g->>'game_id')::int = 9004),
                     'board: frozen line -6.5, marked locked');
select pg_temp.check((select (g->>'line')::numeric = -11.5 and not (g->>'line_locked')::boolean
                             and (g->>'line_lock_at')::timestamp = ((pg_temp.ct('3 days'))::date - 1) + time '12:00'
                        from jsonb_array_elements(public.bowlmania_board()->'games') g where (g->>'game_id')::int = 9002),
                     'board: 9002 shows the current line, not final, locks noon the day before');
-- The market moves before the lock: the board follows it.
update public.all_games set line = -13.5 where "GameId" = 9002;
select pg_temp.check((select (g->>'line')::numeric from jsonb_array_elements(public.bowlmania_board()->'games') g
                       where (g->>'game_id')::int = 9002) = -13.5, 'unlocked line follows all_games.line');

-- ---- end of season: finalize is a no-op while games remain --------------------------------
reset role;
select pg_temp.check(public.bowlmania_finalize() is null, 'no finalize with games left');
select pg_temp.check(not exists (select 1 from public.bowlmania_results), 'no results row yet');

-- Make every game final. 9003 gets its matchup and a line (Georgia -2.5; L and L2 pick it before
-- kickoff), then everything ends, each graded against its frozen line:
--   9001 KSU -3.5, Tulsa 24-21 outright: Tulsa covers.        L Tulsa (W)
--   9002 UNT -13.5 (frozen at the lock), Buffalo 30-27: Buffalo. L UNT (L), L2 Buffalo (W)
--   9004 Alabama -6.5, 20-17: Cincinnati.                     L Alabama (L)
--   9003 Georgia -2.5, Ohio State 31-28: Ohio State.          L Georgia (L), L2 Ohio State (W)
-- L 1, L2 2.
insert into public.all_games ("GameId", cfb_season, week, "Start (CT)", "Away", "Home", line)
  values (9003, 2026, 18, pg_temp.ct('30 days'), 'Ohio State', 'Georgia', -2.5);
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.bowlmania_pick(9003, 'Georgia');
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.bowlmania_pick(9003, 'Ohio State');
reset role;
update public.all_games set "AwayPts" = 24, "HomePts" = 21, "Status" = 'final' where "GameId" = 9001;  -- Tulsa
update public.all_games set "AwayPts" = 30, "HomePts" = 27, "Status" = 'final' where "GameId" = 9002;  -- Buffalo
-- Kickoffs passed (title game last).
update public.all_games set "Start (CT)" = pg_temp.ct('-2 hours') where "GameId" = 9002;
update public.all_games set "Start (CT)" = pg_temp.ct('-30 minutes'), "AwayPts" = 31, "HomePts" = 28, "Status" = 'final'
 where "GameId" = 9003;  -- Ohio State
-- Final but its line isn't frozen yet: not graded until the cron job freezes it.
select pg_temp.check((select not (g->>'final')::boolean from jsonb_array_elements(public.bowlmania_board()->'games') g
                       where (g->>'game_id')::int = 9003), 'no frozen line = not graded yet');
select pg_temp.check(public.bowlmania_lock_lines() = 2, '9002 and 9003 frozen');
-- The market moving after the lock changes nothing.
update public.all_games set line = -1.5 where "GameId" = 9002;
select pg_temp.check((select line from public.bowlmania_games where game_id = 9002) = -13.5, '9002 frozen at -13.5');
select pg_temp.check((select (e->>'wins')::int from jsonb_array_elements(public.bowlmania_board()->'entries') e
                       where (e->>'team_id')::int = 1) = 1, 'L ends with 1 cover');
select pg_temp.check((select (e->>'wins')::int from jsonb_array_elements(public.bowlmania_board()->'entries') e
                       where (e->>'team_id')::int = 4) = 2, 'L2 ends with 2 covers');
-- L2's 9003 pick won't stand alone for the tiebreak test: give L the 9002 cover by hand.
update public.bowlmania_picks set pick = 'Buffalo' where team_id = 1 and game_id = 9002;
select pg_temp.check((select (e->>'wins')::int from jsonb_array_elements(public.bowlmania_board()->'entries') e
                       where (e->>'team_id')::int = 1) = 2, 'L now 2');

-- Tiebreak 1 (balance) is live until final: L 5000 vs L2 5000, still tied; then L2 wins chips.
select pg_temp.check((select count(distinct e->>'rank') from jsonb_array_elements(public.bowlmania_board()->'entries') e) = 1,
                     'tied on wins and balance: shared rank before the flip');
update public.casino_wallets set balance = 7000 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check((select e->>'team_id' from jsonb_array_elements(public.bowlmania_board()->'entries') e
                       where (e->>'rank')::int = 1) = '4', 'more casino money breaks the tie (live)');
update public.casino_wallets set balance = 5000 where user_id = '44444444-4444-4444-4444-444444444444';

-- Finalize: snapshot + coin, once.
-- 9005 (CFP) never finishes here: it must not hold up the end of Bowl Mania.
select pg_temp.check((public.bowlmania_finalize()->>'finalized')::boolean, 'finalize runs when every bowl is final');
select pg_temp.check((select seed from public.bowlmania_results where season = 2026) = 'bowlmania:2026:9003:31-28',
                     'seed = season + last game + its score');
select pg_temp.check((select bool_and(final_balance = 5000) from public.bowlmania_entries), 'balances snapshotted');
select pg_temp.check((select bool_and(coin = encode(sha256(convert_to('bowlmania:2026:9003:31-28:' || team_id, 'UTF8')), 'hex'))
                        from public.bowlmania_entries), 'coin = sha256(seed:team_id), checkable by anyone');
-- Lower hash wins the flip.
select pg_temp.check((select e->>'team_id' from jsonb_array_elements(public.bowlmania_board()->'entries') e where (e->>'rank')::int = 1)
                     = (select team_id::text from public.bowlmania_entries order by coin limit 1), 'lowest hash ranks first');
select pg_temp.check((select count(distinct e->>'rank') from jsonb_array_elements(public.bowlmania_board()->'entries') e) = 2,
                     'no shared rank after the flip');
-- Snapshot holds: casino money after the end changes nothing; a second run changes nothing.
update public.casino_wallets set balance = 999999 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((public.bowlmania_finalize()->>'already')::boolean, 'second finalize is a no-op');
select pg_temp.check((select (e->>'balance')::bigint from jsonb_array_elements(public.bowlmania_board()->'entries') e
                       where (e->>'team_id')::int = 1) = 5000, 'board shows the snapshot, not the live balance');
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.refused($$select public.bowlmania_join(true)$$, 'bowlmania: it''s over for this season');
reset role;
select 'bowlmania ok';
