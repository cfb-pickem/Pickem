-- Asking for a seat at a table you see, across rooms, and test players out of sight (20261231010000). Run: tools/casino/run.sh ask_join
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create temp table who (w text primary key, u uuid);
insert into who values ('club', 'a0000000-0000-0000-0000-000000000007'), ('vegas', 'a0000000-0000-0000-0000-000000000008'), ('main', 'a0000000-0000-0000-0000-000000000009'),
  ('test1', 'a0000000-0000-0000-0000-00000000000a'), ('test2', 'a0000000-0000-0000-0000-00000000000b');
create or replace function pg_temp.u(p text) returns uuid language sql as $$ select u from who where w = p $$;
create or replace function pg_temp.me(p text) returns void language sql as $$ select casino_test.as_user(pg_temp.u(p)) $$;
create or replace function pg_temp.err(p text, call text) returns text language plpgsql as $$
begin perform pg_temp.me(p); execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.tid(p text, g text) returns bigint language sql as $$ select (public.casino_my_seat(pg_temp.u(p), g)).table_id $$;
create or replace function pg_temp.sees(p text, other text) returns jsonb language plpgsql as $$
begin perform pg_temp.me(p); return (select x from jsonb_array_elements(public.casino_here('lobby')->'playing') x where x->>'name' = public.casino_name(pg_temp.u(other))); end $$;
create or replace function pg_temp.answer(p text, yes boolean) returns text language plpgsql as $$
begin perform pg_temp.me(p); return public.casino_join_answer((select max(id) from public.casino_join_requests), yes)->'answered'->>'status'; end $$;
create or replace function pg_temp.fresh() returns void language sql as $$ update public.casino_join_requests set decided_at = now() - interval '2 minutes', created_at = now() - interval '3 minutes' where status in ('declined', 'expired') $$;

do $$ declare w text; begin for w in select who.w from who loop perform pg_temp.me(w); perform public.casino_enter(); end loop; end $$;
update public.casino_wallets set balance = 15000000 where user_id = pg_temp.u('club');
update public.casino_wallets set balance = 400000 where user_id = pg_temp.u('vegas');
update public.casino_wallets set balance = 60000 where user_id = pg_temp.u('main');
insert into public.casino_vip (user_id, status) values (pg_temp.u('club'), 'vegas'), (pg_temp.u('vegas'), 'vegas') on conflict (user_id) do update set status = 'vegas';
update public.casino_wallets set room = 'tenm' where user_id = pg_temp.u('club');
update public.casino_wallets set room = 'vegas' where user_id = pg_temp.u('vegas');
select pg_temp.check(public.casino_my_room(pg_temp.u('club')) = 'tenm' and public.casino_my_room(pg_temp.u('vegas')) = 'vegas', 'rooms');

-- ---------- the screenshot: the Club player has a seat at a shared table, the Vegas player a solo table ----------
select pg_temp.me('club'), public.casino_sit('blackjack', false);
select pg_temp.me('vegas'), public.casino_here('lobby'), public.casino_sit('blackjack', true);   -- his page last said "lobby"
select pg_temp.check(pg_temp.sees('club', 'vegas') is null, 'the who''s here list doesn''t have him at a table');
select pg_temp.check(pg_temp.err('club', format('public.casino_join_table(%s)', pg_temp.tid('vegas', 'blackjack'))) is null, 'asking by table works anyway');
select pg_temp.me('vegas');
select pg_temp.check(public.casino_here('blackjack')->'incoming'->0->>'name' = public.casino_name(pg_temp.u('club')), 'the host has the request');
-- mid-hand: accepted, nobody moves
update public.casino_seats set riding = 5000 where user_id = pg_temp.u('vegas') and left_at is null;
select pg_temp.check(pg_temp.answer('vegas', true) = 'accepted', 'accepted, the hand goes on');
select pg_temp.check(pg_temp.tid('club', 'blackjack') <> pg_temp.tid('vegas', 'blackjack'), 'not seated mid-hand');
update public.casino_seats set riding = 0 where user_id = pg_temp.u('vegas') and left_at is null;
-- and not while the guest's own hand is out
update public.casino_seats set riding = 100000 where user_id = pg_temp.u('club') and left_at is null;
select pg_temp.me('club'), public.casino_here('blackjack');
select pg_temp.check(pg_temp.tid('club', 'blackjack') <> pg_temp.tid('vegas', 'blackjack'), 'his own hand first');
update public.casino_seats set riding = 0 where user_id = pg_temp.u('club') and left_at is null;
select pg_temp.me('club');
select pg_temp.check(public.casino_here('blackjack')->'outgoing'->>'status' = 'seated', 'seated between hands');
select pg_temp.check(pg_temp.tid('club', 'blackjack') = pg_temp.tid('vegas', 'blackjack'), 'at the same table');

-- ---------- the host's limits for everybody, everybody's own room and odds ----------
select pg_temp.check(public.casino_my_room(pg_temp.u('club')) = 'tenm', 'the guest''s room didn''t move');
select pg_temp.me('club');
select pg_temp.check(public.casino_bj_state()->'limits' @> '{"room": "vegas", "min": 5000, "max": null}', 'his page gets the host''s limits');
select pg_temp.me('vegas');
select pg_temp.check(public.casino_bj_state()->'limits' = 'null', 'the host''s page: his own');
select pg_temp.check(pg_temp.err('club', 'public.casino_bj_bet(4999)') = 'casino: the smallest bet at this table is 5,000', 'under the Vegas minimum');
select pg_temp.check(pg_temp.err('club', 'public.casino_bj_bet2(5000, 100, 0)') is null, '5,000 is fine here, and a small side bet');
select pg_temp.check((select limit_room = 'vegas' and bet_room = 'tenm' and riding = 5100 from public.casino_seats where user_id = pg_temp.u('club') and left_at is null), 'Vegas limits, Club odds');
-- the host gets up: what rides keeps the limits it went in under, the next bet goes by his own room
update public.casino_seats set left_at = now() where user_id = pg_temp.u('vegas') and game = 'blackjack' and left_at is null;
select pg_temp.check(public.casino_table_room(pg_temp.tid('club', 'blackjack')) is null, 'no host, no host''s limits');
do $$ begin perform public.casino_seat_stake((public.casino_my_seat(pg_temp.u('club'), 'blackjack')).id, 5000, '{"kind": "double"}'); end $$;
update public.casino_seats set riding = 0 where user_id = pg_temp.u('club') and left_at is null;
do $$ begin
  perform public.casino_seat_stake((public.casino_my_seat(pg_temp.u('club'), 'blackjack')).id, 5000, '{"kind": "bet"}');
  raise exception 'FAIL: a 5,000 bet by a Club player on his own';
exception when others then perform pg_temp.check(sqlerrm like '%smallest bet is a diamond%', sqlerrm); end $$;
update public.casino_seats set left_at = now(), riding = 0 where left_at is null;

-- ---------- the Club: nobody under 10,000,000, by any door ----------
select pg_temp.me('club'), public.casino_sit('blackjack', true), public.casino_here('blackjack');
select pg_temp.check(pg_temp.sees('main', 'club')->>'why_not' = 'the $10 Million Club takes 10,000,000 Picky Bucks', 'the reason, for the row');
select pg_temp.check(pg_temp.err('main', format('public.casino_join_table(%s)', pg_temp.tid('club', 'blackjack'))) = 'casino: can''t join: the $10 Million Club takes 10,000,000 Picky Bucks', 'can''t ask');
select pg_temp.check(pg_temp.err('main', format('public.casino_join_request(%s)', (select id from public.casino_presence where user_id = pg_temp.u('club')))) like '%10,000,000%', 'nor the old way');
-- somebody with the money is let in and leaves again; the table is shared now and still a Club table
update public.casino_wallets set balance = 11000000 where user_id = pg_temp.u('vegas');
select pg_temp.me('vegas'), public.casino_join_table(pg_temp.tid('club', 'blackjack'));
select pg_temp.check(pg_temp.answer('club', true) = 'seated', 'ten million: come in');
select pg_temp.check(pg_temp.err('vegas', 'public.casino_bj_bet(5000)') = 'casino: the smallest bet at this table is 100,000', 'the Club''s minimum for a Vegas guest');
select pg_temp.check(pg_temp.err('main', format('public.casino_sit(''blackjack'', false, %s)', pg_temp.tid('club', 'blackjack'))) = 'casino: the $10 Million Club takes 10,000,000 Picky Bucks', 'no walking up to it either');
select pg_temp.me('main'), public.casino_sit('blackjack', false);
select pg_temp.check(pg_temp.tid('main', 'blackjack') <> pg_temp.tid('club', 'blackjack'), 'and the lobby''s Join picks another table');
-- the money is gone before the seat is: accepted, then under ten million
update public.casino_seats set left_at = now() where left_at is null;
select pg_temp.me('club'), public.casino_sit('race', true);
select pg_temp.me('vegas'), public.casino_join_table(pg_temp.tid('club', 'race'));
update public.casino_seats set riding = 100000 where user_id = pg_temp.u('club') and left_at is null;
select pg_temp.check(pg_temp.answer('club', true) = 'accepted', 'races too: accepted, bets are in');
update public.casino_wallets set balance = 400000 where user_id = pg_temp.u('vegas');
update public.casino_seats set riding = 0 where user_id = pg_temp.u('club') and left_at is null;
select pg_temp.me('vegas');
select pg_temp.check(public.casino_here('race')->'outgoing' @> '{"status": "expired"}' and pg_temp.tid('vegas', 'race') is null, 'not into the Club without the money');

-- ---------- downstairs is open: the Club player at a main floor race, 50,000 at most ----------
update public.casino_seats set left_at = now() where left_at is null;
select pg_temp.me('main'), public.casino_sit('race', true);
select pg_temp.me('club'), public.casino_join_table(pg_temp.tid('main', 'race'));
select pg_temp.check(pg_temp.answer('main', true) = 'seated', 'seated');
select pg_temp.me('club');
select pg_temp.check(public.casino_race_state()->'limits' @> '{"room": "main", "min": 1, "max": 50000}', 'main floor limits on his page');
select pg_temp.check(pg_temp.err('club', 'public.casino_race_bet(1, 50001)') = 'casino: bets at this table are 1 to 50,000', 'no max bet stays upstairs');
select pg_temp.check(pg_temp.err('club', 'public.casino_race_bet(1, 10)') is null, 'and no diamond needed');

-- ---------- a no, a rest, a timeout, nobody home ----------
update public.casino_seats set left_at = now(), riding = 0 where left_at is null;
select pg_temp.me('main'), public.casino_sit('blackjack', true);
select pg_temp.me('club'), public.casino_join_table(pg_temp.tid('main', 'blackjack'));
select pg_temp.check(pg_temp.answer('main', false) = 'declined', 'declined');
select pg_temp.check(pg_temp.err('club', format('public.casino_join_table(%s)', pg_temp.tid('main', 'blackjack'))) like '%passed. Give it a minute.', 'a minute''s rest');
select pg_temp.fresh();
select pg_temp.me('club'), public.casino_join_table(pg_temp.tid('main', 'blackjack'));
update public.casino_join_requests set created_at = now() - interval '31 seconds' where status = 'pending';
select pg_temp.me('club');
select pg_temp.check(public.casino_here('lobby')->'outgoing' @> '{"status": "expired", "note": "timeout"}', 'timeout');
select pg_temp.fresh();
update public.casino_seats set last_seen = now() - interval '3 minutes' where user_id = pg_temp.u('main');
update public.casino_presence set seen_at = now() - interval '3 minutes' where user_id = pg_temp.u('main');
select pg_temp.check(pg_temp.err('club', format('public.casino_join_table(%s)', pg_temp.tid('main', 'blackjack'))) = 'casino: they just left', 'nobody home');
select pg_temp.check(not has_function_privilege('anon', 'public.casino_join_table(bigint)', 'execute') and has_function_privilege('authenticated', 'public.casino_join_table(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.casino_join_ask(uuid, uuid, text)', 'execute'), 'who may call what');

-- ---------- test players ----------
update public.casino_seats set left_at = now(), riding = 0 where left_at is null;
update public.teams set team_name = 'zz Casino Test ' || right(user_id::text, 1) where user_id in (pg_temp.u('test1'), pg_temp.u('test2'));
select pg_temp.me('test1'), public.casino_sit('blackjack', false), public.casino_here('blackjack');
select pg_temp.me('main'), public.casino_sit('blackjack', false), public.casino_here('blackjack');
select pg_temp.check(pg_temp.tid('main', 'blackjack') <> pg_temp.tid('test1', 'blackjack'), 'never seated with a test player');
select pg_temp.me('test2'), public.casino_sit('blackjack', false);
select pg_temp.check(pg_temp.tid('test2', 'blackjack') = pg_temp.tid('test1', 'blackjack'), 'two test players sit together');
select pg_temp.check(pg_temp.sees('main', 'test1') is null and pg_temp.sees('test2', 'test1') is not null and pg_temp.sees('test2', 'main') is null, 'who sees whom');
select pg_temp.me('main');
select pg_temp.check(public.casino_feed()::text not like '%zz Casino Test%' and jsonb_array_length(public.casino_feed()) > 0, 'not in the feed');
select pg_temp.check(public.casino_leaderboard()->'players' @> '[{"is_me": true}]' and (public.casino_leaderboard()->'players')::text not like '%zz Casino Test%', 'not on the Leaderboard');
select pg_temp.me('test2');
select pg_temp.check(public.casino_feed()::text like '%zz Casino Test%' and (public.casino_leaderboard()->'players')::text like '%zz Casino Test%', 'a test player sees them');
select 'ask_join: all passed';
