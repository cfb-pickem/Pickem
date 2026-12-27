-- Picky Punishment after half an hour straight (20261231060000, once a day: 20261231070000). Run: tools/casino/run.sh punish_half_hour
--   1. 30 minutes of bets is due, 29 isn't; off = never; bets before the migration never count (the table starts empty)
--   2. a pause of 4:59 doesn't reset it, more than 5 minutes does; stopping for 5 minutes at 31 minutes: not due any more
--   3. it waits: a blackjack hand, an open round, a hold'em seat; craps bets left alone don't block it for good
--   4. shown once whichever tab asks, not again right after or after another half hour that day (noon to noon Chicago), again the next day
--   5. the sixth refill still works, once a night, comes first, and starts the half hour over
--   6. money that isn't a bet (refill, tax, gifts) isn't play; hold'em pots are; no chips move; grants
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select to_jsonb(' || call || ')' into r; reset role; return r;
exception when others then reset role; raise; end $$;
create or replace function pg_temp.due(u uuid) returns boolean language sql as $$ select (pg_temp.as(u, 'public.casino_status()')->'diamond'->>'punish')::boolean $$;
create or replace function pg_temp.take(u uuid) returns text language sql as $$ select pg_temp.as(u, 'public.casino_punish_take()') #>> '{}' $$;
-- a bet that went in some time ago (minutes)
create or replace function pg_temp.bet(u uuid, ago numeric, g text default 'slots') returns void language sql as $$
  insert into public.casino_ledger (user_id, game, delta, balance_after, note, created_at) values (u, g, -1, 100, '{"bet": 1}', now() - ago * interval '1 minute') $$;
-- one bet a minute from `a` minutes ago to `b` minutes ago, a different game each time
create or replace function pg_temp.play(u uuid, a numeric, b numeric) returns void language sql as $$
  select pg_temp.bet(u, x, (array['slots', 'roulette', 'blackjack', 'race'])[1 + (x::int % 4)]) from generate_series(a, b, -1) x $$;
create or replace function pg_temp.fresh(u uuid) returns void language sql as $$ delete from public.casino_play_streaks where user_id = u $$;

do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; i int; bal bigint; t bigint; s bigint; k bigint; noon timestamptz;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[A, B]) x;
  perform pg_temp.check((select count(*) = 0 from public.casino_play_streaks), '1: starts empty');
  perform pg_temp.play(A, 30, 0);
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '1: off');
  update public.casino_extras_cfg set enabled = true where part = 'punish';
  select balance into bal from public.casino_wallets where user_id = A;
  perform pg_temp.check(pg_temp.due(A), '1: 30 minutes, four games');
  perform pg_temp.check(not pg_temp.due(B), '1: not somebody else');
  perform pg_temp.fresh(A); perform pg_temp.play(A, 29, 0);
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '1: 29 is not 30');
  -- 2
  perform pg_temp.fresh(A); perform pg_temp.play(A, 32, 20); perform pg_temp.bet(A, 15.02); perform pg_temp.play(A, 14, 0);
  perform pg_temp.check(pg_temp.due(A), '2: a short pause changes nothing');
  perform pg_temp.fresh(A); perform pg_temp.play(A, 50, 20); perform pg_temp.play(A, 14.9, 0);
  perform pg_temp.check(not pg_temp.due(A) and (select last_at - started_at < interval '15 minutes' from public.casino_play_streaks where user_id = A), '2: a real break starts it over');
  perform pg_temp.fresh(A); perform pg_temp.play(A, 40, 6);
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '2: stopped six minutes ago: left alone');
  perform pg_temp.bet(A, 0); perform pg_temp.check(not pg_temp.due(A), '2: and back from it: from zero');
  -- 3
  perform pg_temp.fresh(A); perform pg_temp.play(A, 31, 0);
  insert into public.casino_tables (game, private, max_seats) values ('blackjack', true, 1) returning id into t;
  insert into public.casino_seats (table_id, seat, game, user_id, name, riding) values (t, 1, 'blackjack', A, 'A', 100) returning id into s;
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '3: a hand is open');
  update public.casino_seats set riding = 0 where id = s;
  perform pg_temp.check(pg_temp.due(A), '3: the hand is over');
  update public.casino_seats set left_at = now() where id = s;
  insert into public.casino_tables (game, private, max_seats) values ('holdem', true, 1) returning id into t;
  insert into public.casino_seats (table_id, seat, game, user_id, name, riding) values (t, 1, 'holdem', A, 'A', 0) returning id into s;
  perform pg_temp.check(not pg_temp.due(A), '3: a hold''em seat');
  update public.casino_seats set left_at = now() where id = s;
  insert into public.casino_rounds (user_id, game, bet) values (A, 'poker', 100) returning id into k;
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '3: cards dealt, not drawn');
  update public.casino_rounds set updated_at = now() - interval '4 days' where id = k;
  perform pg_temp.check(pg_temp.due(A), '3: bets left there days ago are not play');
  update public.casino_rounds set status = 'done' where id = k;
  -- 4
  perform pg_temp.check(pg_temp.take(A) = 'long' and pg_temp.take(A) is null and not pg_temp.due(A), '4: once');
  perform pg_temp.bet(A, 0); perform pg_temp.check(not pg_temp.due(A), '4: the next bet: quiet');
  perform pg_temp.check((select started_at = last_at and shown = 1 from public.casino_play_streaks where user_id = A), '4: the clock starts at that bet');
  update public.casino_play_streaks set started_at = now() - interval '29 minutes 59 seconds' where user_id = A;
  perform pg_temp.bet(A, 0); perform pg_temp.check(not pg_temp.due(A), '4: not yet');
  update public.casino_play_streaks set started_at = now() - interval '30 minutes' where user_id = A;
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null and pg_temp.as(A, 'public.casino_punish_show()') = 'false', '4: a second half hour the same day: nothing');
  update public.casino_play_streaks set started_at = now() - interval '5 hours' where user_id = A;
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '4: nor after five hours');
  -- the last moment of the day before, and the first of this one
  noon := (public.casino_night()::timestamp + interval '12 hours') at time zone 'America/Chicago';
  update public.casino_play_streaks set shown_at = noon where user_id = A;
  perform pg_temp.check(not pg_temp.due(A) and pg_temp.take(A) is null, '4: had it at noon today: done for today');
  update public.casino_play_streaks set shown_at = noon - interval '1 second' where user_id = A;
  perform pg_temp.check(pg_temp.due(A), '4: had it just before noon: that was the day before');
  perform pg_temp.check(pg_temp.as(A, 'public.casino_punish_show()') = 'true' and pg_temp.as(A, 'public.casino_punish_show()') = 'false', '4: the next day it comes again, once, on an old page too');
  perform pg_temp.check((select balance = bal from public.casino_wallets where user_id = A), '6: no chips moved');
  -- 5
  insert into public.casino_broke_nights (user_id, night, refills) values (A, public.casino_night(), 6);
  perform pg_temp.fresh(A); perform pg_temp.play(A, 31, 0);
  perform pg_temp.check(pg_temp.take(A) = 'broke' and pg_temp.take(A) is null and not pg_temp.due(A), '5: the sixth refill first, and only one of the two');
  update public.casino_broke_nights set refills = 12 where user_id = A;
  perform pg_temp.bet(A, 0); perform pg_temp.check(not pg_temp.due(A), '5: once a night');
  update public.casino_play_streaks set started_at = now() - interval '31 minutes' where user_id = A;
  perform pg_temp.check(pg_temp.take(A) = 'long' and pg_temp.take(A) is null, '5: one of each in a day: half an hour after it, the other one');
  -- and the other way round: the half hour's doesn't use up the sixth refill's
  update public.casino_broke_nights set shown_at = null where user_id = A;
  perform pg_temp.check(pg_temp.take(A) = 'broke', '5: the sixth refill still comes after a half hour one');
  -- 6
  insert into public.casino_ledger (user_id, game, delta, balance_after) values (B, 'tax', -500, 1), (B, 'broke', 1000, 1), (B, 'daily', 100, 1), (B, 'blackjack', 200, 1), (B, 'robbery', -5, 1);
  perform pg_temp.check(not exists (select 1 from public.casino_play_streaks where user_id = B), '6: not a bet');
  perform public.casino_result_log(B, 'slots', 'classic', 0, 0, '{}');
  perform pg_temp.check((select last_at = now() from public.casino_play_streaks where user_id = B), '6: a free spin is');
  perform pg_temp.fresh(B);
  perform public.casino_apply(B, 'slots', 5000, '{"bet": 1}');
  r := pg_temp.as(B, 'public.casino_holdem_solo(3, 1000)');
  perform pg_temp.check((select last_at is not null from public.casino_play_streaks where user_id = B), '6: a buy-in');
  perform pg_temp.fresh(B);
  update public.casino_holdem_nl_players p set total = p.total + 20 from public.casino_seats x where x.id = p.seat_id and x.user_id = B;
  perform pg_temp.check((select last_at = now() from public.casino_play_streaks where user_id = B), '6: chips into a hold''em pot');
  perform pg_temp.check((select array_agg(p.proname::text order by p.proname::text) from pg_proc p where p.proname in ('casino_punish_straight', 'casino_play_break', 'casino_play_mark', 'casino_play_bet_trg', 'casino_play_holdem_trg',
      'casino_mid_round', 'casino_punish_why', 'casino_punish_due', 'casino_punish_take', 'casino_punish_show') and has_function_privilege('authenticated', p.oid, 'execute')) = '{casino_punish_show,casino_punish_take}'
    and not has_function_privilege('anon', 'public.casino_punish_take()', 'execute') and not has_table_privilege('authenticated', 'public.casino_play_streaks', 'select'), '6: grants');
end $$;
