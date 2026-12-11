-- The new Lord: first wallet to 1,000,000 Picky Bucks, once ever, race-safe, never from the client.
-- Run with tools/casino/run.sh lord. Any raised exception = FAIL.
-- Cast (tools/casino/mirror.sql): L = 1111... (team 1 'Loser'), L2 = 4444... (team 4 'Loser 2'),
-- C = 6666... the commissioner (Chuck P, the old lord: can't crown himself).
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

insert into public.casino_wallets (user_id, balance) values
  ('11111111-1111-1111-1111-111111111111', 990000),
  ('44444444-4444-4444-4444-444444444444', 990000),
  ('66666666-6666-6666-6666-666666666666', 990000);

-- THRESHOLD (each case rolled back, so the real race below starts with no lord).
begin;
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 9999, null);
select pg_temp.check(not exists (select 1 from public.casino_lord), '999,999 is not a lord');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 1, null);
select pg_temp.check((select team_id = 1 and team_name = 'Loser' and balance_at_crowning = 1000000
                        and user_id = '11111111-1111-1111-1111-111111111111' from public.casino_lord), 'exactly 1,000,000 crowns L');
-- A later crosser never replaces the lord, and the lord dropping and re-crossing changes nothing.
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 500000, null);
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', -900000, null);
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 950000, null);
select pg_temp.check((select count(*) = 1 and bool_and(team_id = 1 and balance_at_crowning = 1000000) from public.casino_lord),
  'one lord, first one, never changes');
select pg_temp.check(not public.casino_lord_crown('44444444-4444-4444-4444-444444444444', 5000000), 'crown again is a no-op');
rollback;

-- The commissioner (the old lord) crossing first crowns nobody; the next loser to cross is the lord.
begin;
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', 20000, null);
select pg_temp.check(not exists (select 1 from public.casino_lord), 'commissioner does not crown himself');
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 10000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'L2 crowned after the commissioner');
rollback;

-- Losses never crown (a wallet already over the line from before the rule, losing a bet).
begin;
update public.casino_wallets set balance = 1500000 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select team_id from public.casino_lord) = 1, 'update past the line crowns (setup sanity)');
rollback;
begin;
alter table public.casino_wallets disable trigger casino_lord_crowning;
update public.casino_wallets set balance = 1500000 where user_id = '11111111-1111-1111-1111-111111111111';
alter table public.casino_wallets enable trigger casino_lord_crowning;
select public.casino_take_bet('11111111-1111-1111-1111-111111111111', 'test', 100, null);
select pg_temp.check(not exists (select 1 from public.casino_lord), 'a loss over the line does not crown');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 200, null);
select pg_temp.check((select team_id from public.casino_lord) = 1, 'the next win does');
rollback;

-- Settlement path: a table seat paying out past the line crowns (casino_seat_settle -> casino_apply).
begin;
insert into public.casino_tables (id, game, private, max_seats) values (9001, 'blackjack', true, 1);
insert into public.casino_seats (id, table_id, seat, game, user_id, name, riding)
values (9001, 9001, 1, 'blackjack', '44444444-4444-4444-4444-444444444444', 'Loser 2', 5000);
select public.casino_seat_settle(9001, 5000, 10000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'seat settle crowns');
rollback;

-- THE CLIENT CAN'T CROWN.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
do $$ begin perform public.casino_lord_crown('11111111-1111-1111-1111-111111111111', 2000000); raise exception 'FAIL: client crowned';
exception when insufficient_privilege then null; end $$;
do $$ begin insert into public.casino_lord (user_id, team_name, balance_at_crowning) values ('11111111-1111-1111-1111-111111111111', 'x', 1);
  raise exception 'FAIL: client inserted a lord'; exception when insufficient_privilege then null; end $$;
do $$ begin update public.casino_lord set team_name = 'x'; raise exception 'FAIL: client updated the lord';
exception when insufficient_privilege then null; end $$;
do $$ begin perform user_id from public.casino_lord; raise exception 'FAIL: client read user_id';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_lord_view('11111111-1111-1111-1111-111111111111'); raise exception 'FAIL: client called lord_view';
exception when insufficient_privilege then null; end $$;
select pg_temp.check(public.casino_status()->'lord' = 'null'::jsonb, 'status: no lord yet');
reset role;

-- TWO CROSSING AT ONCE: two real sessions (dblink). A crosses and holds its transaction open; B crosses and
-- must wait on A's lord row. A rolls back -> B is the lord. Then B rolls back too, and the real race:
-- A commits first -> A is the lord, B's insert does nothing.
create extension if not exists dblink;
create or replace function pg_temp.cs() returns text language sql as $$
  select format('dbname=%s host=%s port=%s user=postgres', current_database(),
                split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'))
$$;
select dblink_connect('a', pg_temp.cs());
select dblink_connect('b', pg_temp.cs());

select dblink_exec('a', 'begin');
select dblink_exec('b', 'begin');
select * from dblink('a', $q$select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 20000, null)$q$) as t(b bigint);
select dblink_send_query('b', $q$select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 30000, null)$q$);
select pg_sleep(0.5);
select pg_temp.check(dblink_is_busy('b') = 1, 'B waits on A''s lord row');
select dblink_exec('a', 'rollback');
select * from dblink_get_result('b') as t(b bigint);
select * from dblink_get_result('b') as t(b bigint);
select pg_temp.check((select lord from dblink('b', 'select team_id from public.casino_lord') as t(lord bigint)) = 4,
  'A rolled back: B is the lord');
select dblink_exec('b', 'rollback');
select pg_temp.check(not exists (select 1 from public.casino_lord), 'both rolled back: no lord');

select dblink_exec('a', 'begin');
select dblink_exec('b', 'begin');
select * from dblink('a', $q$select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 20000, null)$q$) as t(b bigint);
select dblink_send_query('b', $q$select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 30000, null)$q$);
select pg_sleep(0.5);
select pg_temp.check(dblink_is_busy('b') = 1, 'B waits on A''s lord row (2)');
select dblink_exec('a', 'commit');
select * from dblink_get_result('b') as t(b bigint);
select * from dblink_get_result('b') as t(b bigint);
select dblink_exec('b', 'commit');
select dblink_disconnect('a');
select dblink_disconnect('b');
select pg_temp.check((select count(*) from public.casino_lord) = 1, 'exactly one lord after the race');
select pg_temp.check((select team_id = 1 and balance_at_crowning = 1010000 from public.casino_lord), 'A (first to commit) is the lord');
select pg_temp.check((select balance from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444') = 1020000,
  'B still got paid');

-- What the page sees.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_status()->'lord'->>'is_me')::boolean, 'L: is_me');
select pg_temp.check(public.casino_status()->'lord'->>'name' = 'Loser', 'L: lord name');
select pg_temp.check((public.casino_enter()->'lord'->>'team_id')::bigint = 1, 'enter returns the lord');
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(not (public.casino_status()->'lord'->>'is_me')::boolean, 'L2: not me');
select pg_temp.check((select team_name from public.casino_lord) = 'Loser', 'authenticated reads the lord row');
reset role;
set role anon;
select casino_test.as_user(null);
select pg_temp.check((select count(*) from public.casino_lord) = 1, 'anon reads the lord row');
select pg_temp.check(not (public.casino_status()->'lord'->>'is_me')::boolean, 'anon: not me');
reset role;
