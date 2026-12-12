-- Playing now + join a friend's table (20261212110000_casino_join.sql). Run: tools/casino/run.sh join
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to authenticated;
-- the "Playing now" row for a team, from the caller's view
create or replace function pg_temp.row(v jsonb, team text) returns jsonb language sql as $$
  select x from jsonb_array_elements(v->'playing') x where x->>'name' = team $$;
grant execute on function pg_temp.row(jsonb, text) to authenticated;
create temp table pid (team text primary key, id bigint);
grant select on pid to authenticated;
create or replace function pg_temp.pid(team text) returns bigint language sql as $$ select id from pid where pid.team = $1 $$;
grant execute on function pg_temp.pid(text) to authenticated;

-- L (Loser) sits alone at a solo blackjack table; L2 is on the slots; both check in.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_enter();
select public.casino_sit('blackjack', true);
select public.casino_here('blackjack');
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_enter();
select public.casino_here('slots');
reset role;
insert into pid select public.casino_name(user_id), id from public.casino_presence;

set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(pg_temp.row(public.casino_here('slots'), 'Loser') @> '{"game": "blackjack", "joinable": true, "room": "main"}',
                     'L2 sees Loser playing blackjack, joinable');
select pg_temp.check(pg_temp.row(public.casino_here('slots'), 'Loser 2') @> '{"me": true, "joinable": false}', 'my own row is not joinable');
-- slots is not a table game
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.row(public.casino_here('blackjack'), 'Loser 2') @> '{"game": "slots", "joinable": false, "why_not": "not a table game"}',
                     'slots player shows, no Join');
-- non-members can't check in or ask
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check(pg_temp.err('public.casino_here(''slots'')') like 'casino: league members only%', 'no-team check-in refused');
select pg_temp.check(pg_temp.err('public.casino_join_request(1)') like 'casino: league members only%', 'no-team request refused');
reset role;
set role anon;
select pg_temp.check(pg_temp.err('public.casino_here(''slots'')') like 'permission denied%', 'anon check-in refused');
reset role;

-- L2 asks; one open request at a time; L sees it; only the host can answer.
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check((public.casino_join_request(pg_temp.pid('Loser'))->'outgoing') @> '{"status": "pending", "host": "Loser", "game": "blackjack"}',
                     'request pending');
select pg_temp.check(pg_temp.err('public.casino_join_request(pg_temp.pid(''Loser''))') = 'casino: you already have a request out', 'one request at a time');
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(jsonb_array_length(public.casino_here('blackjack')->'incoming') = 1
                     and (public.casino_here('blackjack')->'incoming'->0) @> '{"name": "Loser 2", "game": "blackjack"}', 'host sees the request');
reset role;
create temp table req as select id from public.casino_join_requests where status = 'pending';
grant select on req to authenticated;
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(pg_temp.err('public.casino_join_answer((select id from req), true)') = 'casino: no such request', 'requester cannot accept their own request');
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select public.casino_enter();
select pg_temp.check(pg_temp.err('public.casino_join_answer((select id from req), true)') = 'casino: no such request', 'a stranger cannot accept it');
reset role;
-- internals and tables are closed to the API
set role authenticated;
select pg_temp.check(pg_temp.err('public.casino_join_try_seat(1)') like 'permission denied%', 'client cannot seat anybody');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_join_requests)') like 'permission denied%', 'client cannot read requests');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_presence)') like 'permission denied%', 'client cannot read presence');
reset role;

-- Accept mid-hand: L has money on the felt, so the solo table waits for the hand to end.
update public.casino_seats set riding = 100
 where user_id = '11111111-1111-1111-1111-111111111111' and game = 'blackjack' and left_at is null;
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_join_answer((select id from req), true)->'answered') @> '{"status": "accepted"}', 'accepted, waiting on the hand');
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check((public.casino_here('slots')->'outgoing') @> '{"status": "accepted"}', 'still accepted mid-hand');
reset role;
select pg_temp.check(not exists (select 1 from public.casino_seats where user_id = '44444444-4444-4444-4444-444444444444' and left_at is null),
                     'no seat before the hand ends');
update public.casino_seats set riding = 0
 where user_id = '11111111-1111-1111-1111-111111111111' and game = 'blackjack' and left_at is null;
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check((public.casino_here('slots')->'outgoing') @> '{"status": "seated", "host": "Loser"}', 'seated once the hand is over');
reset role;
select pg_temp.check((select count(*) from public.casino_seats s join public.casino_tables t on t.id = s.table_id
                       where s.left_at is null and s.game = 'blackjack' and not t.private and t.max_seats = 6
                         and s.user_id in ('11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444')
                       group by s.table_id) = 2, 'both at one shared table (the solo table opened up)');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check((public.casino_bj_state()->>'solo')::boolean = false, 'blackjack view: a shared table now');
reset role;

-- Decline, then the cooldown; timeout.
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000008');
select public.casino_enter();
select public.casino_here('lobby');
select public.casino_join_request(pg_temp.pid('Loser'));
reset role;
create temp table req2 as select id from public.casino_join_requests where status = 'pending';
grant select on req2 to authenticated;
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_join_answer((select id from req2), false)->'answered') @> '{"status": "declined"}', 'declined');
select casino_test.as_user('a0000000-0000-0000-0000-000000000008');
select pg_temp.check((public.casino_here('lobby')->'outgoing') @> '{"status": "declined", "host": "Loser"}', 'requester learns it was declined');
select pg_temp.check(pg_temp.err('public.casino_join_request(pg_temp.pid(''Loser''))') = 'casino: Loser passed. Give it a minute.', 'cooldown after a decline');
select casino_test.as_user('a0000000-0000-0000-0000-000000000009');
select public.casino_enter();
select public.casino_join_request(pg_temp.pid('Loser'));
reset role;
update public.casino_join_requests set created_at = now() - interval '31 seconds'
 where requester = 'a0000000-0000-0000-0000-000000000009' and status = 'pending';
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000009');
select pg_temp.check((public.casino_here('lobby')->'outgoing') @> '{"status": "expired", "note": "timeout"}', 'unanswered request times out');
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(jsonb_array_length(public.casino_here('blackjack')->'incoming') = 0, 'the expired banner is gone for the host');
reset role;
select pg_temp.check(not exists (select 1 from public.casino_seats where left_at is null and user_id in
  ('a0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000009')), 'declined / timed-out requesters got no seat');

-- Seat limits: a full table can't be joined.
update public.casino_tables set max_seats = 2 where id = (select table_id from public.casino_seats
  where user_id = '11111111-1111-1111-1111-111111111111' and game = 'blackjack' and left_at is null);
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-00000000000a');
select public.casino_enter();
select pg_temp.check(pg_temp.row(public.casino_here('lobby'), 'Loser') @> '{"joinable": false, "why_not": "table full"}', 'full table: no Join');
select pg_temp.check(pg_temp.err('public.casino_join_request(pg_temp.pid(''Loser''))') = 'casino: can''t join: table full', 'full table refused');
reset role;

-- High Roller Room: the commissioner plays solo in the room; a regular can't ask in, a Black Diamond can.
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select public.casino_enter();
select public.casino_room('high');
select public.casino_sit('race', true);
select public.casino_here('race');
reset role;
insert into pid select public.casino_name(user_id), id from public.casino_presence on conflict (team) do nothing;
update public.casino_wallets set broke_grants = 500 where user_id = 'a0000000-0000-0000-0000-00000000000b';
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.row(public.casino_here('lobby'), 'Commish') @> '{"room": "high", "joinable": false}', 'regular: no Join into the High Roller Room');
select pg_temp.check(pg_temp.err('public.casino_join_request(pg_temp.pid(''Commish''))') like 'casino: can''t join: High Roller Room%', 'regular refused');
select casino_test.as_user('a0000000-0000-0000-0000-00000000000b');
select public.casino_enter();
reset role;
update public.casino_wallets set broke_grants = 500 where user_id = 'a0000000-0000-0000-0000-00000000000b';
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-00000000000b');
select public.casino_sit('race', true);   -- their own solo race in the main room: moved out of it on seating
select pg_temp.check(pg_temp.row(public.casino_here('race'), 'Commish') @> '{"joinable": true}', 'Black Diamond may ask');
select public.casino_join_request(pg_temp.pid('Commish'));
reset role;
create temp table req3 as select id from public.casino_join_requests where status = 'pending';
grant select on req3 to authenticated;
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.check((public.casino_join_answer((select id from req3), true)->'answered') @> '{"status": "seated"}', 'commissioner lets the Black Diamond in');
reset role;
select pg_temp.check((select room from public.casino_wallets where user_id = 'a0000000-0000-0000-0000-00000000000b') = 'high', 'the guest walked into the High Roller Room');
select pg_temp.check((select t.room from public.casino_seats s join public.casino_tables t on t.id = s.table_id
                       where s.user_id = 'a0000000-0000-0000-0000-00000000000b' and s.game = 'race' and s.left_at is null) = 'high',
                     'guest seated at the High Roller race table');
select pg_temp.check((select count(*) from public.casino_seats where user_id = 'a0000000-0000-0000-0000-00000000000b' and left_at is null) = 1,
                     'their old solo seat is gone');

-- Hold'em with Picky's bots has no human seat to give.
update public.casino_wallets set balance = 10000 where user_id = 'a0000000-0000-0000-0000-00000000000c';
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-00000000000c');
select public.casino_enter();
select public.casino_holdem_solo(2, 1000);
select public.casino_here('holdem');
reset role;
insert into pid select public.casino_name(user_id), id from public.casino_presence on conflict (team) do nothing;
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.row(public.casino_here('blackjack'), 'Loser 12') @> '{"game": "holdem", "joinable": false, "why_not": "playing Picky''s bots"}',
                     'bot table: no Join');
reset role;

-- Presence drops 45 s after the last check-in.
update public.casino_presence set seen_at = now() - interval '46 seconds' where user_id = '44444444-4444-4444-4444-444444444444';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.row(public.casino_here('blackjack'), 'Loser 2') is null, 'gone from Playing now after 45 s');
reset role;
select 'join: all passed';
