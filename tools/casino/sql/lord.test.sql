-- The Lord: the first wallet to cross 1,000,000 Picky Bucks is crowned; from then on the crown goes to
-- whoever holds the most (wallet + felt) with 1,000,000 or more, live; until somebody does, the Lord keeps it,
-- broke or not (Charlie 2026-12-24, 20261225140000), race-safe, never from the client. set constraints all immediate inside a begin block
-- makes the deferred crown hand-over run after each statement, the way it runs after each real transaction.
-- Run with tools/casino/run.sh lord. Any raised exception = FAIL.
-- Cast (tools/casino/mirror.sql): L = 1111... (team 1 'Loser'), L2 = 4444... (team 4 'Loser 2'),
-- C = 6666... the commissioner (Chuck P): same rules as everybody since 20261223200000 (Charlie 2026-12-23).
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

insert into public.casino_wallets (user_id, balance) values
  ('11111111-1111-1111-1111-111111111111', 990000),
  ('44444444-4444-4444-4444-444444444444', 990000),
  ('66666666-6666-6666-6666-666666666666', 990000);

-- THRESHOLD (each case rolled back, so the real race below starts with no lord).
begin;
set constraints all immediate;
update public.casino_wallets set balance = 100 where user_id = '66666666-6666-6666-6666-666666666666';   -- L and L2 only here
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 9999, null);
select pg_temp.check(not exists (select 1 from public.casino_lord), '999,999 is not a lord');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 1, null);
select pg_temp.check((select team_id = 1 and team_name = 'Loser' and balance_at_crowning = 1000000
                        and user_id = '11111111-1111-1111-1111-111111111111' from public.casino_lord), 'exactly 1,000,000 crowns L');
select pg_temp.check((select not moved from public.casino_lord), 'the first crowning is the full coronation');
-- A richer wallet takes the crown (a hand-over: moved); the old lord only gets it back by being richest again.
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 500000, null);
select pg_temp.check((select count(*) = 1 and bool_and(team_id = 4 and balance_at_crowning = 1490000 and active and moved)
                        from public.casino_lord), 'L2 is richer: L2 is the lord (changed hands)');
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 5000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'winning more above the line is not a crossing');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', -900000, null);
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 950000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'L re-crossed but L2 is still richer: L2 keeps it');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 500000, null);
select pg_temp.check((select count(*) = 1 and bool_and(team_id = 1 and balance_at_crowning = 1550000) from public.casino_lord),
  'L is richest: L is the lord again');
select pg_temp.check((select array_agg(team_id order by reign) from public.casino_lord_reigns) = array[1, 4, 1]::bigint[]
                     and (select reign from public.casino_lord) = (select max(reign) from public.casino_lord_reigns), 'three reigns logged');
select pg_temp.check(not public.casino_lord_crown('11111111-1111-1111-1111-111111111111', 5000000), 'the lord crowning again is a no-op');
-- The Lord drops back with L2 still over the line: the crown goes to L2.
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', -1540000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'L dropped back: the crown goes to L2');
-- The Lord goes under the line, then flat broke: nobody else has a million, so he keeps it (Charlie 2026-12-24).
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', -1490000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'L is richer (10,000 vs 5,000) but under the line: L2 keeps it');
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', -5000, null);
select pg_temp.check((select balance from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444') = 0
                     and (select team_id = 4 and active from public.casino_lord), 'L2 is broke and still the Lord');
select pg_temp.check(public.casino_reload_phrase() like 'Loser 2 is the smartest%', 'and the statement is still his');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 989999, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'L at 999,999 does not take it');
-- Money on the felt counts, as it does for the ranking: 1,000,000 in total takes it, before and after the bet settles.
do $$ begin
  update public.casino_wallets set balance = balance - 6000 where user_id = '11111111-1111-1111-1111-111111111111';
  insert into public.casino_rounds (user_id, game, bet) values ('11111111-1111-1111-1111-111111111111', 'poker', 6000);
end $$;
select pg_temp.check((select team_id from public.casino_lord) = 4, 'a bet from 999,999 is still 999,999');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 1, null);
select pg_temp.check((select team_id = 1 and moved and balance_at_crowning = 1000000 from public.casino_lord), 'L reaches 1,000,000 (wallet + felt): the crown moves');
update public.casino_rounds set status = 'done', payout = 0 where user_id = '11111111-1111-1111-1111-111111111111' and status = 'open';
select pg_temp.check((select team_id from public.casino_lord) = 1, 'L loses the bet, 994,000: still the Lord');
-- Both over the line: the richest wears it.
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 1200000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'L2 comes back with 1,200,000: his again');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 106000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'L at 1,100,000 under a 1,200,000 Lord: no change');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 100001, null);
select pg_temp.check((select team_id from public.casino_lord) = 1, 'L passes him at 1,200,001: the crown moves');
select pg_temp.check((select array_agg(moved order by reign) from public.casino_lord_reigns) = array[false, true, true, true, true, true, true],
                     'one coronation, then hand-overs');
rollback;

-- The commissioner plays by the same rules: nothing under the line, crowned when he crosses first, keeps it only
-- while he's the richest, takes it back by passing the Lord.
begin;
set constraints all immediate;
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', 9999, null);
select pg_temp.check(not exists (select 1 from public.casino_lord), 'commissioner at 999,999 is not a lord, richest or not');
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', 10001, null);
select pg_temp.check((select team_id = 5 and user_id = '66666666-6666-6666-6666-666666666666' and balance_at_crowning = 1010000
                        and active and not moved from public.casino_lord), 'commissioner crossing first gets the full coronation');
select pg_temp.check(public.casino_reload_phrase() = public.casino_name('66666666-6666-6666-6666-666666666666')
                     || ' is the smartest CFB Genius I have ever met', 'the statement carries his name, once');
select pg_temp.check((select (p->>'is_lord')::boolean and (p->>'commissioner')::boolean
                        from jsonb_array_elements(public.casino_leaderboard()->'players') p where (p->>'team_id')::bigint = 5),
                     'the board marks him Lord');
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 20000, null);
select pg_temp.check((select team_id from public.casino_lord) = 5, 'a tie keeps the crown on the commissioner, like anyone');
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 1, null);
select pg_temp.check((select team_id = 4 and moved from public.casino_lord), 'L2 passes him: he loses it');
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', 1, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'no edge for him: a tie leaves it with L2');
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', 1, null);
select pg_temp.check((select team_id = 5 and moved from public.casino_lord), 'he passes the Lord: he takes it');
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', -1000000, null);
select pg_temp.check((select team_id from public.casino_lord) = 4, 'he drops back: L2 has it again');
rollback;
-- Already the richest when the rule changed: nothing moves until the next casino transaction, anybody's.
begin;
set constraints all immediate;
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 10000, null);
alter table public.casino_wallets disable trigger user;
update public.casino_wallets set balance = 2000000 where user_id = '66666666-6666-6666-6666-666666666666';
alter table public.casino_wallets enable trigger user;
select pg_temp.check((select team_id from public.casino_lord) = 4, 'no transaction, no hand-over');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', -1, null);
select pg_temp.check((select team_id = 5 and moved from public.casino_lord), 'the next transaction hands him the crown');
rollback;

-- Losses never crown (a wallet already over the line from before the rule, losing a bet).
begin;
update public.casino_wallets set balance = 1500000 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check((select team_id from public.casino_lord) = 1, 'update past the line crowns (setup sanity)');
rollback;
begin;
set constraints all immediate;   -- the VIP sync's deferred trigger can't be pending across ALTER TABLE
alter table public.casino_wallets disable trigger casino_lord_crowning;
update public.casino_wallets set balance = 1500000 where user_id = '11111111-1111-1111-1111-111111111111';
alter table public.casino_wallets enable trigger casino_lord_crowning;
select public.casino_take_bet('11111111-1111-1111-1111-111111111111', 'test', 100, null);
select pg_temp.check(not exists (select 1 from public.casino_lord), 'a loss over the line does not crown');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 200, null);
select pg_temp.check(not exists (select 1 from public.casino_lord), 'a win that stays over the line is not a crossing');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', -600000, null);
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 200000, null);
select pg_temp.check((select team_id from public.casino_lord) = 1, 'dropping under and crossing back does');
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
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
do $$ begin perform public.casino_lord_crown('66666666-6666-6666-6666-666666666666', 2000000); raise exception 'FAIL: commissioner crowned himself';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_lord_sync(); raise exception 'FAIL: commissioner ran the hand-over';
exception when insufficient_privilege then null; end $$;
do $$ begin update public.casino_lord set team_name = 'x'; raise exception 'FAIL: commissioner updated the lord';
exception when insufficient_privilege then null; end $$;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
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
-- must wait on A (the crown lock). A rolls back -> B is the lord. Then B rolls back too, and the real race:
-- A commits first, then B's crossing goes through -> B, the latest to cross, is the lord; two reigns, one row.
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
select pg_temp.check(dblink_is_busy('b') = 1, 'B waits on A''s crown');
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
select pg_temp.check(dblink_is_busy('b') = 1, 'B waits on A''s crown (2)');
select dblink_exec('a', 'commit');
select * from dblink_get_result('b') as t(b bigint);
select * from dblink_get_result('b') as t(b bigint);
select dblink_exec('b', 'commit');
select dblink_disconnect('a');
select dblink_disconnect('b');
select pg_temp.check((select count(*) from public.casino_lord) = 1, 'exactly one lord after the race');
select pg_temp.check((select team_id = 4 and balance_at_crowning = 1020000 and moved from public.casino_lord), 'B (richer) took it over');
select pg_temp.check((select array_agg(team_id order by reign) from public.casino_lord_reigns where kind = 'crowned') = array[1, 4]::bigint[],
  'A reigned first, then B');
select pg_temp.check((select balance from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444') = 1020000,
  'B still got paid');

-- What the page sees.
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check((public.casino_status()->'lord'->>'is_me')::boolean, 'L2: is_me');
select pg_temp.check(public.casino_status()->'lord'->>'name' = 'Loser 2', 'L2: lord name');
select pg_temp.check((public.casino_enter()->'lord'->>'team_id')::bigint = 4, 'enter returns the lord');
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(not (public.casino_status()->'lord'->>'is_me')::boolean, 'L: not me');
select pg_temp.check((select team_name from public.casino_lord) = 'Loser 2', 'authenticated reads the lord row');
reset role;
set role anon;
select casino_test.as_user(null);
select pg_temp.check((select count(*) from public.casino_lord) = 1, 'anon reads the lord row');
select pg_temp.check(not (public.casino_status()->'lord'->>'is_me')::boolean, 'anon: not me');
reset role;

-- THE STATEMENT FLIPS TO THE LORD (typed and Diamond one-tap), the coronation is seen once, the commissioner's admin.
select pg_temp.check(public.casino_reload_phrase() = 'Loser 2 is the smartest CFB Genius I have ever met', 'the statement is the Lord''s');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test',
  -(select balance from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111'), null);
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
do $$
declare r jsonb; lv jsonb;
begin
  perform pg_temp.check(public.casino_status()->>'phrase' = 'Loser 2 is the smartest CFB Genius I have ever met', 'status phrase');
  r := public.casino_broke('Chuck P is the smartest CFB Genius I have ever met');
  perform pg_temp.check(not (r->>'ok')::boolean and r->>'reason' = 'phrase'
                        and r->>'phrase' = 'Loser 2 is the smartest CFB Genius I have ever met', 'Chuck P''s statement is dead: ' || r::text);
  r := public.casino_broke('  loser 2  is the smartest cfb genius i have ever met. ');
  perform pg_temp.check((r->>'ok')::boolean and (r->>'balance')::bigint = 1000, 'the Lord''s statement pays: ' || r::text);
  begin perform public.casino_broke_tap('Loser 2 is the smartest CFB Genius I have ever met'); raise exception 'FAIL: tap for a non-Diamond';
  exception when raise_exception then if sqlerrm <> 'casino: Diamond members only' then raise; end if; end;
  -- the coronation: L hasn't seen this reign
  lv := public.casino_status()->'lord';
  perform pg_temp.check(not (lv->>'seen')::boolean and (lv->>'reign')::bigint > 0, 'coronation unseen: ' || lv::text);
  perform public.casino_lord_seen((lv->>'reign')::bigint);
  perform pg_temp.check((public.casino_status()->'lord'->>'seen')::boolean, 'coronation seen');
  begin perform public.casino_lord_admin('reset'); raise exception 'FAIL: a member reset the lord';
  exception when raise_exception then if sqlerrm <> 'casino: commissioner only' then raise; end if; end;
end $$;
reset role;
-- the Diamond one-tap: same path, same ledger row
update public.casino_wallets set broke_grants = 225 where user_id = '11111111-1111-1111-1111-111111111111';
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', -1000, null);
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
do $$
declare r jsonb;
begin
  r := public.casino_broke_tap('Chuck P is the smartest CFB Genius I have ever met');
  perform pg_temp.check(not (r->>'ok')::boolean and r->>'reason' = 'phrase', 'tap with the old statement refused');
  r := public.casino_broke_tap('Loser 2 is the smartest CFB Genius I have ever met');
  perform pg_temp.check((r->>'ok')::boolean and (r->>'balance')::bigint = 1000, 'tap pays');
end $$;
-- a wallet opened after the crowning starts out having seen it
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select pg_temp.check((public.casino_enter()->'lord'->>'seen')::boolean, 'new wallet: no coronation replay');
reset role;
select pg_temp.check((select string_agg(game || ':' || delta || ':' || coalesce(note::text, 'null'), ',' order by id)
                        from public.casino_ledger where user_id = '11111111-1111-1111-1111-111111111111' and game = 'broke')
                     = 'broke:1000:null,broke:1000:null', 'typed and tapped refills log the same row');
select pg_temp.check((select broke_grants from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111') = 226,
                     'both count as refills');

-- the commissioner: view, reset (Chuck P's statement is back), then a fresh crossing crowns again
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
do $$
declare a jsonb;
begin
  a := public.casino_lord_admin();
  perform pg_temp.check(a->'lord'->>'name' = 'Loser 2' and jsonb_array_length(a->'history') = 2
                        and a->'history'->0->>'kind' = 'crowned', 'admin view: ' || a::text);
  a := public.casino_lord_admin('reset');
  perform pg_temp.check(a->'lord' = 'null'::jsonb and a->>'phrase' = 'Chuck P is the smartest CFB Genius I have ever met'
                        and a->'history'->0->>'kind' = 'reset' and a->'history'->0->>'name' = 'Loser 2', 'admin reset: ' || a::text);
  perform pg_temp.check(public.casino_status()->'lord' = 'null'::jsonb, 'no lord after the reset');
  perform pg_temp.check(not exists (select 1 from jsonb_array_elements(public.casino_leaderboard()->'players') p
                                     where (p->>'is_lord')::boolean), 'nobody marked lord on the board');
  begin perform public.casino_lord_admin('nuke'); raise exception 'FAIL: bad action';
  exception when raise_exception then if sqlerrm <> 'casino: view or reset' then raise; end if; end;
end $$;
reset role;
select pg_temp.check((select count(*) from public.casino_lord) = 1 and not (select active from public.casino_lord), 'row kept, inactive');
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', -100000, null);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 100000, null);
select pg_temp.check((select active and team_id = 4 and reign = (select max(reign) from public.casino_lord_reigns) from public.casino_lord),
                     'a fresh crossing after the reset crowns again');

-- The new era's Lord goes broke too: nobody has a million, he keeps it; the first one who does takes it.
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test',
  -(select balance from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444'), null);
select pg_temp.check((select team_id from public.casino_lord where active) = 4, 'L2 went broke: still the Lord, the commissioner has 990,000');
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', 10000, null);
select pg_temp.check((select team_id = 5 and moved from public.casino_lord where active), 'the commissioner reaches 1,000,000: his');
select pg_temp.check(public.casino_reload_phrase() like (select team_name from public.casino_lord) || ' is the smartest%', 'the statement follows the crown');
