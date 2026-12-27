-- The prize windows and Picky Tower (20261230120000). Run: tools/casino/run.sh prizes
--   1. off = nothing; 2. the draw: 1 in 1,500, bets of 100 up, the same for every bet size; 3. the hand-over, the windows' turn, taking it off somebody;
--   4. one a day; 5. a test player; 6. it can't break a payout or move a chip; 7. two winners at the same moment; 8. floors, the page, seen, authority
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.play(u uuid, bet bigint) returns void language sql as $$ select public.casino_result_log(u, 'slots', 'classic', bet, 0, '{}') $$;
create or replace function pg_temp.owner(i text) returns text language sql as $$ select public.casino_name(user_id) from public.casino_prize_wins where item = i order by id desc limit 1 $$;
create or replace function pg_temp.win(w text) returns text language sql as $$ select item from public.casino_prize_windows where win = w $$;
create table public.zz_rand (n int); insert into public.zz_rand values (-1);     -- -1 = the real thing
alter function public.casino_rand_int(int) rename to casino_rand_int_real;
create function public.casino_rand_int(p_n int) returns int language plpgsql set search_path = public as $$
begin if p_n = 1500 and (select n from zz_rand) >= 0 then return (select n from zz_rand); end if; return casino_rand_int_real(p_n); end $$;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; na text := public.casino_name(A); nb text := public.casino_name(B); v jsonb; n int; i int; chips numeric;
begin
  -- 1
  update zz_rand set n = 0;
  perform pg_temp.play(A, 1000);
  perform pg_temp.check(not exists (select 1 from casino_prize_wins), 'off: no draw');
  perform casino_test.as_user(A);
  perform pg_temp.check(casino_prizes() = '{"tower": false, "prizes": false}', 'off: the page gets nothing');
  update casino_tier_cfg set enabled = true;
  select sum(balance) into chips from casino_wallets;
  -- 2 (by hand here; the real draw is counted at the end)
  perform pg_temp.play(A, 99); perform pg_temp.check(not exists (select 1 from casino_prize_wins), 'under 100');
  update zz_rand set n = 1; perform pg_temp.play(A, 50000); perform pg_temp.check(not exists (select 1 from casino_prize_wins), 'a miss is a miss at any size');
  -- 3
  update zz_rand set n = 0; perform pg_temp.play(A, 100);
  perform pg_temp.check(pg_temp.owner('toilet') = na and pg_temp.win('street') = 'duck' and pg_temp.win('club') = 'diamond', 'A has the toilet, the duck is up');
  v := casino_prizes();
  perform pg_temp.check((select count(*) = 8 and count(*) filter (where s->>'owner' is not null) = 1 and count(*) filter (where (s->>'me')::boolean) = 1 from jsonb_array_elements(v->'shelf') s), 'the shelf: one owned, seven nobody''s');
  -- 4
  perform pg_temp.play(A, 100); perform pg_temp.check((select count(*) from casino_prize_wins) = 1, 'one a day');
  perform pg_temp.play(B, 100); perform pg_temp.check(pg_temp.owner('duck') = nb and pg_temp.win('street') = 'truck', 'B has the duck');
  -- all five gone round: the toilet is back in the window, and B takes it off A
  for i in 1 .. 3 loop update casino_prize_wins set at = at - interval '1 day'; perform pg_temp.play(A, 100); end loop;
  perform pg_temp.check(pg_temp.win('street') = 'toilet' and pg_temp.owner('statue') = na, 'round again, the one held longest first: ' || pg_temp.win('street'));
  update casino_prize_wins set at = at - interval '1 day'; perform pg_temp.play(B, 100);
  perform pg_temp.check(pg_temp.owner('toilet') = nb and (select from_user from casino_prize_wins order by id desc limit 1) = A and pg_temp.win('street') = 'duck', 'off A''s floor and onto B''s');
  -- his own thing comes up again: it stays his
  update casino_prize_wins set at = at - interval '1 day'; perform pg_temp.play(B, 100);
  perform pg_temp.check(pg_temp.owner('duck') = nb and (select from_user from casino_prize_wins order by id desc limit 1) is null, 'won it twice');
  perform casino_test.as_user(B); update casino_prize_wins set seen_at = now() where id < (select max(id) from casino_prize_wins);
  perform pg_temp.check((casino_prizes()#>>'{mine,again}')::boolean, 'and it says so'); perform casino_test.as_user(A); update casino_prize_wins set seen_at = null;
  -- the club's window: only from the Club
  update casino_wallets set balance = 10000000, room = 'tenm' where user_id = A; select sum(balance) into chips from casino_wallets;
  update casino_prize_wins set at = at - interval '1 day'; perform pg_temp.play(A, 100000);
  perform pg_temp.check(pg_temp.owner('diamond') = na and pg_temp.win('club') = 'island', 'the Club''s window');
  -- 6
  perform pg_temp.check((select sum(balance) from casino_wallets) = chips and not exists (select 1 from casino_ledger where game ilike '%prize%'), 'not one chip moved');
  -- 8
  perform casino_test.as_user(A); v := casino_prizes();
  perform pg_temp.check((v->>'odds')::int = 1500 and (v->>'min')::int = 100 and (v->>'today')::boolean and v #>> '{people,0,name}' = na and v #>> '{people,0,floor}' = 'tenm' and v #>> '{people,1,floor}' = 'main'
    and v #>> '{windows,club}' = 'island' and jsonb_array_length(v->'shelf') = 8, 'the page: ' || v::text);
  perform pg_temp.check(v::text !~ '[0-9a-f]{8}-[0-9a-f]{4}', 'no user ids');
  perform pg_temp.check(v #>> '{mine,item}' = 'toilet', 'my first one is shown first');
  perform casino_prize_seen((v #>> '{mine,id}')::bigint);
  perform pg_temp.check(casino_prizes() #>> '{mine,item}' = 'truck', 'then the next');
  perform casino_prize_seen(id) from casino_prize_wins;
  perform pg_temp.check(casino_prizes()->'mine' = 'null' and exists (select 1 from casino_prize_wins where user_id = B and seen_at is null), 'only my own can be marked');
  perform pg_temp.check((select string_agg(casino_floor_of(A), ' ') from (select 1) x) = 'tenm', 'floor');
  update casino_wallets set balance = 100000000 where user_id = A; perform pg_temp.check(casino_floor_of(A) = 'club100', '100M');
  update casino_wallets set balance = 9999999, room = 'main' where user_id = A; perform pg_temp.check(casino_floor_of(A) = 'vegas', 'a chip under 10M');
  update casino_wallets set balance = 99999 where user_id = A; perform pg_temp.check(casino_floor_of(A) = 'main', 'a chip under 100K');
  -- 5
  insert into casino_human (user_id, session_id, agent, how) values (B, '*', '', 'test');
  update casino_prize_wins set at = at - interval '1 day'; n := (select count(*) from casino_prize_wins);
  perform pg_temp.play(B, 100); perform pg_temp.check((select count(*) from casino_prize_wins) = n, 'a test player wins nothing');
  delete from casino_human where user_id = B;
  -- switches apart
  update casino_tier_cfg set enabled = false where part = 'prizes'; v := casino_prizes();
  perform pg_temp.check((v->>'tower')::boolean and v->'windows' = 'null' and v->'shelf' = 'null' and v->'mine' = 'null', 'tower without prizes');
  perform pg_temp.play(A, 100); perform pg_temp.check((select count(*) from casino_prize_wins) = n, 'prizes off: no draw');
  update casino_tier_cfg set enabled = true;
end $$;
-- 6: a broken prize desk
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
create trigger boom before insert on public.casino_prize_wins for each row execute function pg_temp.boom();
select pg_temp.play('11111111-1111-1111-1111-111111111111', 777);
select pg_temp.check(exists (select 1 from public.casino_results where bet = 777), 'a broken desk never breaks a payout');
drop trigger boom on public.casino_prize_wins;
-- 7: two rounds hit at the same moment: two different things, one after the other
select dblink_connect(x, format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database())) from unnest(array['a', 'b']) x;
create temp table was as select max(id) id, pg_temp.win('street') w from public.casino_prize_wins;
select dblink_exec('a', 'begin'); select * from dblink('a', $$select public.casino_result_log('11111111-1111-1111-1111-111111111111', 'slots', 'classic', 100, 0, '{}')::text$$) q(x text);
select dblink_send_query('b', $$select public.casino_result_log('44444444-4444-4444-4444-444444444444', 'slots', 'classic', 100, 0, '{}')::text$$);
select pg_sleep(0.3); select dblink_exec('a', 'commit'); select * from dblink_get_result('b') q(x text);
select pg_temp.check((select count(*) = 2 and count(distinct item) = 2 and count(distinct user_id) = 2 from public.casino_prize_wins where id > (select id from was)), 'two winners, two prizes');
-- authority: a player can only look and mark
set role authenticated;
do $$ declare q text; begin
  foreach q in array array['select public.casino_prize_give(null, ''street'', null)', 'select * from public.casino_prize_wins', 'update public.casino_tier_cfg set enabled = true', 'select public.casino_floor_of(null)'] loop
    begin execute q; exception when insufficient_privilege then continue; end; raise exception 'FAIL: open: %', q;
  end loop; end $$;
reset role;
-- 2: the real draw, 300,000 of them: 200 expected, sd 14
update public.zz_rand set n = -1;
do $$ declare hits int; begin
  select count(*) into hits from generate_series(1, 300000) where public.casino_rand_int(1500) = 0;
  perform pg_temp.check(hits between 140 and 260, '1 in 1,500: ' || hits || ' of 300,000');
end $$;
