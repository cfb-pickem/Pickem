-- A bet still going in while its player is moved off the seat (20261223160000_casino_money_fixes.sql):
-- a host's "Let in", the Vegas accept, a room change and the heist. Real parallel sessions (dblink).
-- The bet's transaction is held open while the move runs. The chips must stay on a live seat.
-- Run: tools/casino/run.sh seat_move
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function casino_test.held(p_uid uuid, p_sql text, p_hold float8) returns jsonb language plpgsql as $$
declare res jsonb;
begin
  perform casino_test.as_user(p_uid);
  begin execute 'select ' || p_sql into res;
  exception when raise_exception then return jsonb_build_object('ok', false, 'err', sqlerrm); end;
  perform pg_sleep(p_hold);
  return jsonb_build_object('ok', true, 'res', res);
end $$;
-- p_bet by ua, held open; p_move by ub once the bet is in. A deadlock in either one fails the test.
create or replace function pg_temp.pair(ua uuid, p_bet text, ub uuid, p_move text) returns jsonb language plpgsql as $$
declare ra jsonb; rb jsonb; pa int;
  conn text := format('host=%s port=%s dbname=%s user=postgres',
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database());
begin
  perform dblink_connect('ca', conn); perform dblink_connect('cb', conn);
  select pid into pa from dblink('ca', 'select pg_backend_pid()') as t(pid int);
  perform dblink_send_query('ca', format('select casino_test.held(%L, %L, 0.4)::text', ua, p_bet));
  -- wait until the bet is in and its transaction is being held (or it was refused), however busy the machine is
  for i in 1..400 loop
    exit when dblink_is_busy('ca') = 0 or exists (select 1 from pg_stat_activity where pid = pa and wait_event = 'PgSleep');
    perform pg_sleep(0.025);
    perform pg_stat_clear_snapshot();
  end loop;
  perform dblink_send_query('cb', format('select casino_test.held(%L, %L, 0)::text', ub, p_move));
  select x::jsonb into ra from dblink_get_result('ca') as t(x text); perform * from dblink_get_result('ca') as t(x text);
  select x::jsonb into rb from dblink_get_result('cb') as t(x text); perform * from dblink_get_result('cb') as t(x text);
  perform dblink_disconnect('ca'); perform dblink_disconnect('cb');
  perform pg_temp.check((ra->>'ok')::boolean, p_bet || ' landed: ' || ra::text);
  return rb;
end $$;
create or replace function pg_temp.set_bal(u uuid, b bigint) returns void language sql as $$
  select public.casino_apply(u, 'test', b - balance, null) from public.casino_wallets where user_id = u and balance <> b $$;
-- chips still on a live seat, none left behind on one the player was moved off
create or replace function pg_temp.safe(u uuid, bet bigint, what text) returns void language plpgsql as $$
begin
  perform pg_temp.check(not exists (select 1 from public.casino_seats where user_id = u and left_at is not null and riding > 0), what || ': no chips on a seat he was moved off');
  perform pg_temp.check(public.casino_riding(u) = bet, what || ': the bet is still riding');
end $$;

\set host '''11111111-1111-1111-1111-111111111111'''
\set guest '''44444444-4444-4444-4444-444444444444'''
\set third '''a0000000-0000-0000-0000-000000000007'''
select casino_test.as_user(:host), public.casino_enter();
select casino_test.as_user(:guest), public.casino_enter();
select casino_test.as_user(:third), public.casino_enter();

-- ---------- 1. "Let in" while the guest bets at his own shared table ----------
create or replace procedure pg_temp.let_in(game text, bet text, undo text) language plpgsql as $$
declare h uuid := '11111111-1111-1111-1111-111111111111'; g uuid := '44444444-4444-4444-4444-444444444444';
        k uuid := 'a0000000-0000-0000-0000-000000000007'; rid bigint; r jsonb; ht bigint;
begin
  perform casino_test.as_user(h); perform public.casino_sit(game, true); perform public.casino_here(game);
  perform casino_test.as_user(g); perform public.casino_sit(game, false); perform public.casino_here(game);
  perform casino_test.as_user(k); perform public.casino_sit(game, false, (public.casino_my_seat(g, game)).table_id);
  perform casino_test.as_user(g);
  perform public.casino_join_request((select id from public.casino_presence where user_id = h));
  select max(id) into rid from public.casino_join_requests;
  commit;
  r := pg_temp.pair(g, bet, h, format('public.casino_join_answer(%s, true)', rid));
  perform pg_temp.check((r->>'ok')::boolean, game || ': the host''s answer went through: ' || r::text);
  perform pg_temp.safe(g, 3000, game);
  perform pg_temp.check((select status from public.casino_join_requests where id = rid) = 'accepted', game || ': he moves after this bet');
  -- nothing on the felt any more: now he moves
  if undo is not null then
    commit;
    perform casino_test.as_user(g); execute 'select ' || undo;
    perform public.casino_here(game);
    ht := (public.casino_my_seat(h, game)).table_id;
    perform pg_temp.check((public.casino_my_seat(g, game)).table_id = ht, game || ': and then he is at the host''s table');
  end if;
  update public.casino_join_requests set status = 'cancelled' where status in ('pending', 'accepted');
end $$;
call pg_temp.let_in('race', $q$public.casino_race_add_bet('win', array[1], 3000)$q$, 'public.casino_race_cancel(0)');
call pg_temp.let_in('blackjack', 'public.casino_bj_bet(3000)', null);

-- ---------- 2. Vegas accept, room change, heist while a bet goes in (guest: third) ----------
select pg_temp.set_bal(:third, 120000);
select casino_test.as_user(:third), public.casino_leave('blackjack'), public.casino_race_state();
create temp table acc as select pg_temp.pair(:third, $q$public.casino_race_add_bet('win', array[1], 50000)$q$, :third, 'public.casino_vip_accept()') r;
select pg_temp.check((r->>'ok')::boolean, 'accepted: ' || r::text) from acc;
select pg_temp.safe(:third, 50000, 'vegas accept');
select pg_temp.check((select room from public.casino_wallets where user_id = :third) = 'main', 'he stays in the room the bet is in');

create temp table rm as select pg_temp.pair(:third, $q$public.casino_race_add_bet('win', array[2], 1000)$q$, :third, $q$public.casino_room('main')$q$) r;
select pg_temp.check(r->>'err' = 'casino: finish your hand first', 'room change refused: ' || r::text) from rm;
select pg_temp.safe(:third, 51000, 'room change');
select casino_test.as_user(:third), public.casino_race_cancel(1);
select casino_test.as_user(:third), public.casino_race_cancel(0);

select pg_temp.set_bal(:third, 90000);
update public.casino_vip set status = 'out', kick_no = 1, robbed_kick = 0 where user_id = :third;
create temp table rob as select pg_temp.pair(:third, $q$public.casino_race_add_bet('win', array[1], 50000)$q$, :third,
  $q$public.casino_rob_resolve('a0000000-0000-0000-0000-000000000007', 0.99)$q$) r;
select pg_temp.check(r->>'err' = 'casino: finish your hands first', 'no heist with a bet going in: ' || r::text) from rob;
select pg_temp.safe(:third, 50000, 'heist');
select pg_temp.check((select balance from public.casino_wallets where user_id = :third) = 40000, 'nothing seized');

select casino_test.as_user(:third), public.casino_race_cancel(0);

-- the $10 Million Club, same as every other room
select pg_temp.set_bal(:third, 12000000);
create temp table tm as select pg_temp.pair(:third, $q$public.casino_race_add_bet('win', array[1], 50000)$q$, :third, $q$public.casino_room('tenm')$q$) r;
select pg_temp.check(r->>'err' = 'casino: finish your hand first', '10M room refused: ' || r::text) from tm;
select pg_temp.safe(:third, 50000, '10M room');
select pg_temp.check((select room from public.casino_wallets where user_id = :third) = 'main', 'still on the main floor');
select casino_test.as_user(:third), public.casino_race_cancel(0);

-- the other way round: he walks into the Club first, the bet comes second: the Club's minimum, nothing charged.
create or replace procedure pg_temp.moved_first(what text, game text, bet text, move text) language plpgsql as $$
declare k uuid := 'a0000000-0000-0000-0000-000000000007'; b bigint; r jsonb;
begin
  update public.casino_wallets set room = 'main' where user_id = k;
  perform casino_test.as_user(k);
  if (public.casino_my_seat(k, game)).id is null then perform public.casino_sit(game, false); end if;
  if game = 'race' then perform public.casino_race_state(); end if;
  b := (select balance from public.casino_wallets where user_id = k);
  commit;
  r := pg_temp.pair(k, move, k, bet);
  perform pg_temp.check(not (r->>'ok')::boolean, what || ': the bet is refused: ' || r::text);
  perform pg_temp.safe(k, 0, what);
  perform pg_temp.check((select balance from public.casino_wallets where user_id = k) = b, what || ': nothing charged');
end $$;
call pg_temp.moved_first('10M then race bet', 'race', $q$public.casino_race_add_bet('win', array[1], 50000)$q$, $q$public.casino_room('tenm')$q$);
call pg_temp.moved_first('10M then blackjack bet', 'blackjack', 'public.casino_bj_bet(50000)', $q$public.casino_room('tenm')$q$);

-- ---------- 3. "Let in" to a host in another room, while the guest bets at a different game ----------
do $$
declare h uuid := '11111111-1111-1111-1111-111111111111'; k uuid := 'a0000000-0000-0000-0000-000000000007';
begin
  perform casino_test.as_user(k); perform public.casino_leave('blackjack');   -- changing rooms left him at that table
  perform pg_temp.set_bal(h, 12000000);
  perform casino_test.as_user(h); perform public.casino_leave('blackjack'); perform public.casino_leave('race');
  perform public.casino_room('tenm'); perform public.casino_sit('blackjack', false); perform public.casino_here('blackjack');
  update public.casino_wallets set room = 'main' where user_id = k;
  perform casino_test.as_user(k); perform public.casino_sit('race', false); perform public.casino_race_state(); perform public.casino_here('race');
  delete from public.casino_join_requests;
  perform public.casino_join_request((select id from public.casino_presence where user_id = h));
end $$;
select max(id) as rid from public.casino_join_requests \gset
create temp table xr as select pg_temp.pair(:third, $q$public.casino_race_add_bet('win', array[1], 50000)$q$, :host,
  format('public.casino_join_answer(%s, true)', :rid)) r;
select pg_temp.check((r->>'ok')::boolean, 'answer went through: ' || r::text) from xr;
select pg_temp.safe(:third, 50000, 'let in across rooms');
select pg_temp.check((select room from public.casino_wallets where user_id = :third) = 'main', 'he stays where the bet is');
select casino_test.as_user(:third), public.casino_race_cancel(0);
select casino_test.as_user(:third), public.casino_here('race');
select pg_temp.check((public.casino_my_seat(:third, 'blackjack')).table_id = (public.casino_my_seat(:host, 'blackjack')).table_id
  and (select room from public.casino_wallets where user_id = :third) = 'main', 'at the host''s table, in his own room');

-- ---------- 4. the host's own bet is going in at his solo race table: it stays solo ----------
do $$
declare h uuid := '11111111-1111-1111-1111-111111111111'; g uuid := '44444444-4444-4444-4444-444444444444';
begin
  perform casino_test.as_user(g); perform public.casino_leave('race'); perform public.casino_here('race');
  perform casino_test.as_user(h); perform public.casino_leave('blackjack'); perform public.casino_room('main');
  perform public.casino_sit('race', true); perform public.casino_race_state(); perform public.casino_here('race');
  delete from public.casino_join_requests;
  perform casino_test.as_user(g); perform public.casino_join_request((select id from public.casino_presence where user_id = h));
end $$;
select max(id) as rid from public.casino_join_requests \gset
create temp table hb as select pg_temp.pair(:host, $q$public.casino_race_add_bet('win', array[1], 3000)$q$, :host,
  format('public.casino_join_answer(%s, true)', :rid)) r;
select pg_temp.check((r->>'ok')::boolean, 'answer went through: ' || r::text) from hb;
select pg_temp.safe(:host, 3000, 'host bet');
select pg_temp.check((select t.private from public.casino_tables t where t.id = (public.casino_my_seat(:host, 'race')).table_id), 'not opened up under his bet');

select pg_temp.check(not exists (select 1 from public.casino_wallets w
  where w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), 'books balance');
select 'seat_move: all passed';
