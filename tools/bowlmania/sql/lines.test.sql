-- Bowl Mania lines (20261213150000): noon-day-before lock, frozen copy, half-point/push rule,
-- picks made before the lock graded against the frozen line, and the line sync's two deadlines.
-- Run: tools/bowlmania/run.sh lines
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.ct(i interval) returns timestamp language sql as $$
  select date_trunc('second', (now() at time zone 'America/Chicago') + i) $$;

-- ---- the deadline ---------------------------------------------------------------------------
select pg_temp.check(public.bowlmania_line_lock_at('2026-12-20 14:30') = '2026-12-19 12:00', 'Sat 2:30 PM -> Fri noon');
select pg_temp.check(public.bowlmania_line_lock_at('2027-01-02 11:00') = '2027-01-01 12:00', 'Jan 2 11 AM -> Jan 1 noon');
select pg_temp.check(public.bowlmania_line_lock_at('2026-12-15 00:30') = '2026-12-14 12:00', 'just after midnight -> noon the day before');

-- ---- freeze + half-point (the pool's push rule) ---------------------------------------------
-- 9101: kicks in 2 hours (lock passed), line -7 (whole: the pool's trigger makes it -6.5 or -7.5).
-- 9102: kicks in 4 days (lock open). 9103: kicks in 1 hour with NO line: frozen as a pick'em.
-- 9104: lock passed, no line yet, kickoff tomorrow-ish: waits for the first line.
insert into public.all_games ("GameId", cfb_season, week, "Start (CT)", "Away", "Home", line) values
  (9101, 2026, 17, pg_temp.ct('2 hours'), 'Away A', 'Home A', -7),
  (9102, 2026, 17, pg_temp.ct('4 days'),  'Away B', 'Home B', 3.5),
  (9103, 2026, 17, pg_temp.ct('1 hour'),  'Away C', 'Home C', null),
  (9104, 2026, 17, pg_temp.ct('3 hours'), 'Away D', 'Home D', null);
insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home)
select "GameId", 2026, 'Test Bowl ' || "GameId", 'bowl', "Start (CT)", "Away", "Home" from public.all_games where "GameId" between 9101 and 9104;
select pg_temp.check((select line in (-6.5, -7.5) from public.all_games where "GameId" = 9101), 'all_games: whole line rounded to .5');

select pg_temp.check(public.bowlmania_lock_lines() = 1, 'only 9101 freezes now');
select pg_temp.check((select b.line = a.line and b.line_locked_at is not null
                        from public.bowlmania_games b join public.all_games a on a."GameId" = b.game_id where b.game_id = 9101),
                     '9101 frozen = all_games.line');
select pg_temp.check((select line is null from public.bowlmania_games where game_id = 9102), '9102: lock in the future, not frozen');
select pg_temp.check((select line is null from public.bowlmania_games where game_id = 9103), '9103: no line yet, waits until kickoff');
select pg_temp.check((select line is null from public.bowlmania_games where game_id = 9104), '9104: no line yet');

-- First line after the lock is taken, then frozen.
update public.all_games set line = 2.5 where "GameId" = 9104;
select pg_temp.check(public.bowlmania_lock_lines() = 1, '9104 takes the first line after the lock');
select pg_temp.check((select line from public.bowlmania_games where game_id = 9104) = 2.5, '9104 frozen at 2.5');

-- No line by kickoff: a pick'em, which the half-point rule makes +/-0.5 (straight up).
update public.all_games set "Start (CT)" = pg_temp.ct('-1 minute') where "GameId" = 9103;
select pg_temp.check(public.bowlmania_lock_lines() = 1, '9103 frozen at kickoff');
select pg_temp.check((select line in (-0.5, 0.5) from public.bowlmania_games where game_id = 9103), '9103: pick''em -> +/-0.5');

-- Frozen means frozen: a direct update is refused, a no-op write is fine, other columns still move.
do $$ begin
  update public.bowlmania_games set line = 10.5 where game_id = 9101;
  raise exception 'FAIL: frozen line changed';
exception when others then
  if sqlerrm not like 'bowlmania: the line for game 9101 locked%' then raise; end if;
end $$;
update public.bowlmania_games set bowl = 'Renamed Bowl', updated_at = now() where game_id = 9101;
select pg_temp.check((select bowl = 'Renamed Bowl' from public.bowlmania_games where game_id = 9101), 'other columns still update');
-- The 15-minute sync upserts rows without a line: the frozen line survives it.
insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home)
values (9101, 2026, 'Test Bowl 9101', 'bowl', pg_temp.ct('2 hours'), 'Away A', 'Home A')
on conflict (game_id) do update set bowl = excluded.bowl, start_ct = excluded.start_ct;
select pg_temp.check((select line from public.bowlmania_games where game_id = 9101) in (-6.5, -7.5), 'upsert keeps the frozen line');
-- Any number that lands in the column is a .5 (same trigger as all_games): no push is possible.
insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home, line)
values (9199, 2026, 'Whole Bowl', 'bowl', pg_temp.ct('9 days'), 'X', 'Y', 3);
select pg_temp.check((select line in (2.5, 3.5) from public.bowlmania_games where game_id = 9199), 'whole number -> .5 on the frozen column too');

-- ---- the push case, graded the pool's way ---------------------------------------------------
-- 9101 Home A by exactly 7 (14-7). On -6.5 Home A covers; on -7.5 Away A does. Never a push.
update public.all_games set "AwayPts" = 7, "HomePts" = 14, "Status" = 'final', "Start (CT)" = pg_temp.ct('-3 hours') where "GameId" = 9101;
select pg_temp.check((select winner = case when line = -6.5 then 'Home A' else 'Away A' end and is_final
                        from public.bowlmania_slate(2026) where game_id = 9101), '7-point win graded off the .5 line (no push)');

-- ---- a pick made before the lock is graded against the frozen line -------------------------
-- 9102 Home B -3.5 now. A member takes Home B. The market moves to -7.5 before the lock;
-- Home B wins by 5: covers -3.5 but not the frozen -7.5, so the pick loses.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.bowlmania_join(true);
select pg_temp.check((public.bowlmania_pick(9102, 'Home B')->>'line_locked') = 'false', 'picked while the line was still open');
reset role;
update public.all_games set line = -7.5 where "GameId" = 9102;
-- Lock passes (kickoff moved to in 2 hours), freeze, then the line moves again and the game ends.
update public.all_games set "Start (CT)" = pg_temp.ct('2 hours') where "GameId" = 9102;
select public.bowlmania_lock_lines();
update public.all_games set line = -1.5 where "GameId" = 9102;
select pg_temp.check((select line from public.bowlmania_slate(2026) where game_id = 9102) = -7.5, 'slate shows the frozen -7.5');
update public.all_games set "AwayPts" = 20, "HomePts" = 25, "Status" = 'final', "Start (CT)" = pg_temp.ct('-3 hours') where "GameId" = 9102;
select pg_temp.check((select winner from public.bowlmania_slate(2026) where game_id = 9102) = 'Away B', 'Away B covers the frozen -7.5');
select pg_temp.check((select (e->>'losses')::int >= 1 and not exists (
                        select 1 from public.bowlmania_slate(2026) x where x.game_id = 9102 and x.winner = 'Home B')
                        from jsonb_array_elements(public.bowlmania_board()->'entries') e where (e->>'team_id')::int = 1),
                     'the early Home B pick is a loss');

-- ---- the line sync: Tuesday for the pool, noon-day-before for Bowl Mania bowls -------------
-- Fake ESPN: one scoreboard for every date, every game at spread -9.5 (ESPN home = our home).
create table if not exists extensions.fake_http (content text);
create or replace function extensions.http_get(url text) returns table(content text)
language sql as $$ select f.content from extensions.fake_http f limit 1 $$;
-- 9201: Bowl Mania bowl, kickoff where the pool's Tuesday lock has passed but noon-day-before
--       hasn't (searched for; skipped on the few hours of the week where none exists).
-- 9202: same kickoff, but a pool game (picked): Tuesday rule, no update.
-- 9203: Bowl Mania bowl kicking off in 3 hours: its noon-day-before lock has passed, no update.
-- 9204: CFP (kind cfp, not picked): Tuesday rule.
-- 9205: Bowl Mania bowl, 3 hours out, NO line yet: takes the first line.
do $$
declare k timestamp;
begin
  select t into k
    from generate_series(pg_temp.ct('1 hour'), pg_temp.ct('8 days'), interval '1 hour') t
   where public.line_lock_at(t) <= pg_temp.ct('0') and public.bowlmania_line_lock_at(t) > pg_temp.ct('0')
   order by t limit 1;
  if k is null then
    raise notice 'SKIP 9201/9202: no kickoff right now has the Tuesday lock passed but noon-day-before open';
    k := pg_temp.ct('5 days');
  end if;
  insert into public.all_games ("GameId", cfb_season, week, "Start (CT)", "Away", "Home", line, picked) values
    (9201, 2026, 17, k, 'Away E', 'Home E', -3.5, null),
    (9202, 2026, 17, k, 'Away F', 'Home F', -3.5, true),
    (9203, 2026, 17, pg_temp.ct('3 hours'), 'Away G', 'Home G', -3.5, null),
    (9204, 2026, 17, k, 'Away H', 'Home H', -3.5, null),
    (9205, 2026, 17, pg_temp.ct('3 hours'), 'Away I', 'Home I', null, null);
  insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home) values
    (9201, 2026, 'Sync Bowl', 'bowl', k, 'Away E', 'Home E'),
    (9202, 2026, 'Pool Bowl', 'bowl', k, 'Away F', 'Home F'),
    (9203, 2026, 'Late Bowl', 'bowl', pg_temp.ct('3 hours'), 'Away G', 'Home G'),
    (9204, 2026, 'College Football Playoff Quarterfinal', 'cfp', k, 'Away H', 'Home H'),
    (9205, 2026, 'New Bowl', 'bowl', pg_temp.ct('3 hours'), 'Away I', 'Home I');
  insert into extensions.fake_http values ((
    select jsonb_build_object('events', jsonb_agg(jsonb_build_object(
             'id', id::text,
             'competitions', jsonb_build_array(jsonb_build_object(
               'odds', jsonb_build_array(jsonb_build_object('spread', -9.5)),
               'competitors', jsonb_build_array(
                 jsonb_build_object('homeAway', 'home', 'team', jsonb_build_object('location', 'Home ' || chr(64 + id - 9196), 'id', '1')),
                 jsonb_build_object('homeAway', 'away', 'team', jsonb_build_object('location', 'Away ' || chr(64 + id - 9196), 'id', '2'))))))))::text
      from generate_series(9201, 9205) id));
end $$;
select public.sync_espn_lines(0, 0);
select pg_temp.check((select line from public.all_games where "GameId" = 9201) = -9.5,
                     'Bowl Mania bowl still moves after the pool''s Tuesday lock, until noon the day before');
select pg_temp.check((select line from public.all_games where "GameId" = 9202) =
                     case when public.line_lock_at("Start (CT)") <= pg_temp.ct('0') then -3.5 else -9.5 end, 'pool game keeps the Tuesday lock')
  from public.all_games where "GameId" = 9202;
select pg_temp.check((select line from public.all_games where "GameId" = 9203) = -3.5, 'bowl past noon-day-before: line frozen');
select pg_temp.check((select line from public.all_games where "GameId" = 9204) =
                     case when public.line_lock_at("Start (CT)") <= pg_temp.ct('0') then -3.5 else -9.5 end, 'CFP game keeps the Tuesday lock')
  from public.all_games where "GameId" = 9204;
select pg_temp.check((select line from public.all_games where "GameId" = 9205) = -9.5, 'no line yet: first line taken');
select 'lines ok';
