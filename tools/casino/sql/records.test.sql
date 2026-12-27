-- House Records (20261227000000). Run: tools/casino/run.sh records
--   1. off = nothing is written; 2. each mark by hand; ties stay with the first; under 100 doesn't count; a push keeps a run
--   3. the rebuild gives the same wall as living through it; 4. it can never break or hold up a payout; 5. test players hold nothing
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.bj(u uuid, bet bigint, pay bigint, cards int default 2) returns void language sql as $$
  select public.casino_result_log(u, 'blackjack', 'hand', bet, pay, jsonb_build_object('hands', jsonb_build_array(jsonb_build_object('cards',
    (select jsonb_agg(1) from generate_series(1, cards)), 'bet', bet, 'result', case when pay > bet then 'win' when pay = bet then 'push' else 'lose' end)))) $$;
create or replace function pg_temp.mark(per text, k text) returns text language sql as $$
  select public.casino_name(user_id) || ' ' || trim_scale(value) from public.casino_records where period = per and key = k $$;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; L2 uuid := '44444444-4444-4444-4444-444444444444'; wk text := public.casino_week(); a text := public.casino_name(L); b text := public.casino_name(L2); v jsonb; i int;
begin
  perform pg_temp.bj(L, 100, 200) from generate_series(1, 3);
  perform pg_temp.check(not exists (select 1 from public.casino_records) and not exists (select 1 from public.casino_streaks), 'off: nothing');
  delete from public.casino_results where user_id = L;
  update public.casino_fun_cfg set enabled = true where part = 'records';
  for i in 1 .. 3 loop perform pg_temp.bj(L, 100, 200); end loop;
  perform pg_temp.bj(L, 100, 100); perform pg_temp.bj(L, 100, 250); perform pg_temp.bj(L, 99, 0);        -- a push and a small loss change nothing
  perform pg_temp.check(pg_temp.mark(wk, 'bj_streak') = a || ' 4' and pg_temp.mark('all', 'bj_streak') = a || ' 4', 'a run of 4: ' || pg_temp.mark(wk, 'bj_streak'));
  for i in 1 .. 4 loop perform pg_temp.bj(L2, 100, 200); end loop;
  perform pg_temp.check(pg_temp.mark(wk, 'bj_streak') = a || ' 4', 'a tie stays with the first');
  perform pg_temp.bj(L2, 100, 200, 6);
  perform pg_temp.check(pg_temp.mark(wk, 'bj_streak') = b || ' 5' and pg_temp.mark(wk, 'bj_cards') = b || ' 6', 'passed');
  perform pg_temp.bj(L2, 100, 0); perform pg_temp.bj(L2, 100, 200);
  perform pg_temp.check((select bj from public.casino_streaks where user_id = L2) = 1, 'a loss ends the run');
  perform pg_temp.bj(L, 100, 0, 9);
  perform pg_temp.check(pg_temp.mark(wk, 'bj_cards') = b || ' 6', 'nine cards that lost');
  perform public.casino_result_log(L, 'slots', 'tailgate', 1000, 21000, '{"pay": 20000}');
  perform public.casino_result_log(L2, 'slots', 'classic', 200, 700000, '{"pay": 5000}');               -- the jackpot isn't the reels
  perform public.casino_result_log(L2, 'slots', 'classic', 50, 12500, '{"pay": 12500}');                 -- under 100
  perform pg_temp.check(pg_temp.mark(wk, 'slot_x') = b || ' 25' and pg_temp.mark(wk, 'big_win') = b || ' 699800', 'slots by multiple: ' || pg_temp.mark(wk, 'slot_x') || ', ' || pg_temp.mark(wk, 'big_win'));
  -- last week's rows reach the all-time wall only
  insert into public.casino_results (user_id, game, kind, bet, payout, summary, created_at) values (L, 'slots', 'classic', 100, 25000, '{"pay": 25000}', now() - interval '8 days');
  perform pg_temp.check(pg_temp.mark('all', 'slot_x') = a || ' 250' and pg_temp.mark(wk, 'slot_x') = b || ' 25', 'weeks apart');
  perform casino_test.as_user(L); v := public.casino_wall()->'records';
  perform pg_temp.check((v->>'on')::boolean and (select count(*) from jsonb_array_elements(v->'marks') m where m->>'period' = 'week') = 4 and (select bool_or((m->>'me')::boolean) from jsonb_array_elements(v->'marks') m), 'the page: ' || v::text);
end $$;
-- 3
create temp table lived as select period, key, user_id, value, detail from public.casino_records; create temp table runs as select user_id, bj from public.casino_streaks;
delete from public.casino_records where true; delete from public.casino_streaks where true;
select public.casino_records_rebuild(); select public.casino_records_rebuild();
select pg_temp.check(not exists ((table lived except select period, key, user_id, value, detail from public.casino_records) union all (select period, key, user_id, value, detail from public.casino_records where period in ('all', public.casino_week()) except table lived))
  and not exists (select 1 from runs join public.casino_streaks s using (user_id) where s.bj <> runs.bj), 'the rebuild = living it');
-- 4: a broken summary, and somebody else holding the lock
select public.casino_result_log('11111111-1111-1111-1111-111111111111', 'blackjack', 'hand', 100, 200, '{"hands": "?"}');
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
create trigger boom before insert or update on public.casino_records for each row execute function pg_temp.boom();
select public.casino_result_log('11111111-1111-1111-1111-111111111111', 'slots', 'classic', 100, 8800000, '{"pay": 8800000}');
select pg_temp.check(exists (select 1 from public.casino_results where payout = 8800000), 'a broken wall never breaks a payout');
drop trigger boom on public.casino_records;
select dblink_connect('a', format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()));
select dblink_exec('a', 'begin'); select * from dblink('a', 'select pg_advisory_xact_lock(hashtext(''casino_records''))::text') q(x text);
set statement_timeout = '2s';
select public.casino_result_log('11111111-1111-1111-1111-111111111111', 'slots', 'classic', 100, 9900000, '{"pay": 9900000}');
select pg_temp.check((select count(*) from public.casino_results where payout = 9900000) = 1 and pg_temp.mark('all', 'slot_x') not like '%99000', 'the round counts, the mark waits for the rebuild');
select dblink_exec('a', 'rollback');
insert into public.casino_results (user_id, game, kind, bet, payout, summary) values ('99999999-9999-9999-9999-999999999999', 'blackjack', 'hand', 100, 200, '{"hands": []}');   -- a player who is gone
select public.casino_records_rebuild(); select pg_temp.check(pg_temp.mark('all', 'slot_x') like '% 99000', 'found again');
-- 5
insert into public.casino_human (user_id, session_id, agent, how) values ('44444444-4444-4444-4444-444444444444', '*', '', 'test');
select public.casino_result_log('44444444-4444-4444-4444-444444444444', 'slots', 'classic', 100, 19900000, '{"pay": 19900000}');
select pg_temp.check(pg_temp.mark('all', 'slot_x') like '% 99000', 'a test player');
