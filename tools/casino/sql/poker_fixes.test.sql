-- Hold'em and video poker fixes from the 2026-12-23 bug hunt (20261224020000_casino_poker_fixes.sql).
-- Run: tools/casino/run.sh poker_fixes
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid $$;
create or replace function pg_temp.as_u(n int) returns void language sql as $$ select casino_test.as_user(pg_temp.u(n)) $$;
create or replace function pg_temp.act(n int, a text, amt bigint default null) returns jsonb language plpgsql as $$
begin perform pg_temp.as_u(n); return public.casino_holdem_act(a, amt); end $$;
-- a table with players 7, 8, 9 in seats 1, 2, 3 on these stacks
create or replace function pg_temp.seat3(tid bigint, a bigint, b bigint, c bigint) returns void language plpgsql as $$
begin
  update public.casino_seats set left_at = now(), riding = 0 where user_id in (pg_temp.u(7), pg_temp.u(8), pg_temp.u(9)) and left_at is null;
  insert into public.casino_tables (id, game, private, max_seats) values (tid, 'holdem', false, 6);
  insert into public.casino_seats (table_id, seat, game, user_id, name, riding) values
    (tid, 1, 'holdem', pg_temp.u(7), 'A', a), (tid, 2, 'holdem', pg_temp.u(8), 'B', b), (tid, 3, 'holdem', pg_temp.u(9), 'C', c);
end $$;
do $$ begin for i in 7..9 loop perform pg_temp.as_u(i); perform public.casino_enter(); end loop; end $$;
update public.casino_wallets set balance = 100000 where user_id in (pg_temp.u(7), pg_temp.u(8), pg_temp.u(9));

-- ---------- 13. A raises to 500 and stands up; B and C are all in for 300 and tie: 1,100 is 550 each ----------
begin;
select pg_temp.seat3(9001, 1000, 300, 300);
select public.casino_holdem_start_hand(9001, array[14,16,18,15,17,20, 40, 9,10,11, 41, 12, 42, 0]);
select pg_temp.act(7, 'raise', 500);
select pg_temp.as_u(7), pg_temp.check((public.casino_holdem_stand()->>'cashed_out')::int = 500, 'A leaves with the 500 behind');
select pg_temp.act(8, 'call');
select pg_temp.act(9, 'call');
select pg_temp.check((select array_agg(riding order by seat) from public.casino_seats where table_id = 9001 and left_at is null) = array[550, 550]::bigint[],
  'the 1,100 is shared: ' || (select array_agg(riding order by seat)::text from public.casino_seats where table_id = 9001 and left_at is null));
select pg_temp.check((select (last_hand->'pots'->0->>'amount')::int = 1100 and jsonb_array_length(last_hand->'pots') = 1 from public.casino_holdem_tables where table_id = 9001), 'one pot of 1,100');
rollback;

-- ---------- 15. hand 1 is button/small/big = 1/2/3, A leaves: C had the big blind, so C gets the button ----------
begin;
select pg_temp.seat3(9002, 1000, 300, 1000);
select public.casino_holdem_start_hand(9002, '{}');
select pg_temp.check((select (button, sb_seat, bb_seat) = (1, 2, 3) from public.casino_holdem_tables where table_id = 9002), 'hand 1: 1/2/3');
select pg_temp.act(7, 'fold'); select pg_temp.act(8, 'fold');
select pg_temp.as_u(7), public.casino_holdem_stand();
select public.casino_holdem_start_hand(9002, '{}');
select pg_temp.check((select (button, sb_seat, bb_seat) = (3, 3, 2) from public.casino_holdem_tables where table_id = 9002), 'hand 2: C on the button, B the big blind');
-- and heads up it keeps alternating
do $$ declare s int; begin
  for i in 1..3 loop
    s := (select to_act from public.casino_holdem_tables where table_id = 9002);
    perform pg_temp.act(6 + s, 'fold');
    perform public.casino_holdem_start_hand(9002, '{}');
    perform pg_temp.check((select button = case when i % 2 = 1 then 2 else 3 end and bb_seat <> button from public.casino_holdem_tables where table_id = 9002), 'heads up: the button moves every hand');
  end loop;
end $$;
rollback;

-- ---------- 8. all in, Stand up: he sees the showdown, then he's cashed out ----------
begin;
select pg_temp.seat3(9003, 1000, 300, 1000);
select public.casino_holdem_start_hand(9003, array[14,16,18, 15,17,20, 40, 9,10,11, 41, 12, 42, 0]);
select pg_temp.act(7, 'allin');
select pg_temp.as_u(7), pg_temp.check((public.casino_holdem_stand()->'me'->>'leaving')::boolean, 'leaving after the hand');
select pg_temp.act(8, 'fold');
select pg_temp.act(9, 'call');
select pg_temp.as_u(7);
select pg_temp.check(v->>'phase' = 'showdown' and jsonb_array_length(v->'last_hand'->'winners') > 0 and (v->'me'->>'stack')::int > 0, 'he sees how it ended: ' || v::text)
  from public.casino_holdem_state() v;
create temp table w0 on commit drop as select (select balance from public.casino_wallets where user_id = pg_temp.u(7)) b,
  (select riding from public.casino_seats where table_id = 9003 and user_id = pg_temp.u(7)) r;
update public.casino_tables set phase_at = now() where id = 9003;
select pg_temp.check(v->'table' = 'null'::jsonb and (v->>'balance')::bigint = (select b + r from w0), 'then he is cashed out: ' || v::text) from public.casino_holdem_state() v;
select pg_temp.check((select riding = 0 and left_at is not null from public.casino_seats where table_id = 9003 and user_id = pg_temp.u(7)), 'and off the table');
rollback;

-- ---------- 11. everybody else is all in: call or fold, no raise ----------
begin;
select pg_temp.seat3(9004, 300, 300, 1000);
select public.casino_holdem_start_hand(9004, '{}');
select pg_temp.act(7, 'allin'); select pg_temp.act(8, 'call');
select pg_temp.as_u(9);
select pg_temp.check((c->>'call')::boolean and (c->>'fold')::boolean and not (c->>'raise')::boolean and not (c->>'bet')::boolean, 'call or fold only: ' || c::text)
  from (select public.casino_holdem_state()->'me'->'can' c) x;
rollback;
begin;
select pg_temp.seat3(9005, 300, 1000, 1000);
select public.casino_holdem_start_hand(9005, '{}');
select pg_temp.act(7, 'allin');
select pg_temp.as_u(8);
select pg_temp.check((public.casino_holdem_state()->'me'->'can'->>'raise')::boolean, 'one all in, one with chips left: raising is still on');
rollback;

-- ---------- 16. A is all in for less than the blind bets, B stands up out of turn: nothing left to decide ----------
begin;
select pg_temp.seat3(9006, 15, 1000, 1000);
select public.casino_holdem_start_hand(9006, '{}');   -- button A 15, small blind B, big blind C
select pg_temp.act(7, 'allin');
select pg_temp.act(8, 'call');
select pg_temp.as_u(8), public.casino_holdem_stand();  -- C (20 in, A all in for 15) would only be asked to check
select pg_temp.check((select phase = 'showdown' from public.casino_tables where id = 9006), 'the board runs out at once: ' || (select phase from public.casino_tables where id = 9006));
rollback;
begin;
select pg_temp.seat3(9007, 1000, 1000, 1000);
select public.casino_holdem_start_hand(9007, '{}');
select pg_temp.as_u(8), public.casino_holdem_stand();  -- out of turn, two players with chips left: A still has the turn
select pg_temp.check((select phase = 'preflop' from public.casino_tables where id = 9007) and (select to_act = 1 from public.casino_holdem_tables where table_id = 9007), 'the hand goes on, same turn');
rollback;

-- ---------- 7. a top up after the pause has run out goes in, and is on the table for the next hand ----------
begin;
select pg_temp.as_u(7);
select public.casino_holdem_solo(1, 1000);
do $$ declare t bigint := (public.casino_my_seat(pg_temp.u(7), 'holdem')).table_id; v jsonb; r0 bigint; begin
  update public.casino_tables set phase = 'showdown', phase_at = now() - interval '20 seconds' where id = t;
  update public.casino_holdem_nl_players set in_hand = false, bet = 0, total = 0 where table_id = t;
  r0 := (public.casino_my_seat(pg_temp.u(7), 'holdem')).riding;
  v := public.casino_holdem_buyin(500);
  perform pg_temp.check((public.casino_my_seat(pg_temp.u(7), 'holdem')).riding = r0 + 500, 'the 500 is on the table');
  perform pg_temp.check(v->>'phase' in ('preflop', 'flop', 'turn', 'river', 'showdown'), 'and the next hand is dealt: ' || (v->>'phase'));
  if v->>'phase' = 'preflop' then
    begin perform public.casino_holdem_buyin(100); raise exception 'took it';
    exception when raise_exception then perform pg_temp.check(sqlerrm = 'casino: top up between hands', 'mid-hand it still says no: ' || sqlerrm); end;
  end if;
end $$;
rollback;

-- ---------- 4. video poker: collecting answers with the balance after the win ----------
begin;
select pg_temp.as_u(7);
select public.casino_vpx_start(pg_temp.u(7), 'job', 5, 20, array[12,25,2,6,8, 22,35,48,1,3] || array(select c from generate_series(0, 51) c where c not in (12,25,2,6,8,22,35,48,1,3)));
select public.casino_vpx_draw('{0,1}');
select pg_temp.check((v->>'payout')::bigint = 900 and (v->>'balance')::bigint = 100800, 'the balance has the win in it: ' || v::text)
  from public.casino_vpx_collect() v;
rollback;

select pg_temp.check(not exists (select 1 from information_schema.routine_privileges where routine_schema = 'public' and grantee in ('anon', 'authenticated')
  and routine_name in ('casino_holdem_finish', 'casino_holdem_stand_idle', 'casino_holdem_start_hand', 'casino_holdem_view', 'casino_holdem_bot_move', 'casino_vpx_collect_internal')), 'still private');
select 'poker_fixes: all passed';
