-- Chips a broke Players Club member walked away from don't hold up the 1,000 (20261231200000_casino_forgotten_chips.sql).
-- Run: tools/casino/run.sh forgotten
-- Everything goes through casino_minute_tick(), the way it happens live.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid $$;
create function pg_temp.bal(n int) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = pg_temp.u(n) $$;
create function pg_temp.rid(n int) returns bigint language sql as $$ select public.casino_riding(pg_temp.u(n)) $$;
create function pg_temp.reloads(n int) returns bigint language sql as $$
  select count(*) from public.casino_ledger where user_id = pg_temp.u(n) and note->>'auto' = 'players club auto-reload' $$;
create function pg_temp.me(n int) returns void language sql as $$ select casino_test.as_user(pg_temp.u(n)) $$;
-- the minute job reads its other steps' switches from pg_cron, and tells football the balances: neither is here
create schema if not exists cron;
create table if not exists cron.job (jobname text, command text, active boolean);
create or replace function public.casino_balances_tick() returns text language sql as $$ select null::text $$;
-- a fresh club member with this many chips, all tables and bets cleared (triggers off: no reload while setting up)
create function pg_temp.member(n int, chips bigint) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  update casino_rounds set status = 'done' where user_id = pg_temp.u(n) and status = 'open';
  update casino_seats set riding = 0, left_at = now() where user_id = pg_temp.u(n) and left_at is null;
  delete from casino_ledger where user_id = pg_temp.u(n);
  insert into casino_wallets (user_id, balance) values (pg_temp.u(n), chips) on conflict (user_id) do update set balance = chips, room = 'main', broke_grants = 0;
  insert into casino_vip (user_id, club_at) values (pg_temp.u(n), now()) on conflict (user_id) do update set club_at = now(), status = 'none';
  set local session_replication_role = origin;
end $$;
-- every chip he has is accounted for by the ledger since then
create function pg_temp.adds_up(n int, chips bigint) returns boolean language sql as $$
  select chips + coalesce(sum(delta), 0) = pg_temp.bal(n) from casino_ledger where user_id = pg_temp.u(n) $$;
create function pg_temp.away(n int, mins int) returns void language plpgsql as $$
begin
  update casino_rounds set updated_at = now() - make_interval(mins => mins) where user_id = pg_temp.u(n) and status = 'open';
  update casino_seats set last_seen = now() - make_interval(mins => mins) where user_id = pg_temp.u(n) and left_at is null;
end $$;

-- 1. The bug: 158 in place bets left on a craps table, the rest lost elsewhere. No 1,000, for as long as they lay there.
select pg_temp.member(7, 158);
select public.casino_craps_resolve(pg_temp.u(7), '[{"kind":"place","num":5,"amount":80},{"kind":"place","num":6,"amount":78}]', 1, 3);
select pg_temp.check(pg_temp.bal(7) = 0 and pg_temp.rid(7) = 158 and pg_temp.reloads(7) = 0, 'broke with bets still up');
--    five minutes is not forgotten
select pg_temp.away(7, 5); call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(7) = 0 and pg_temp.rid(7) = 158 and pg_temp.reloads(7) = 0, 'a bet five minutes old stays in play, and no reload');
select pg_temp.away(7, 31); call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(7) = 158 and pg_temp.rid(7) = 0, format('forgotten place bets come back: balance %s riding %s', pg_temp.bal(7), pg_temp.rid(7)));
select pg_temp.check(pg_temp.reloads(7) = 0, 'he has chips, so no 1,000 yet');
select pg_temp.check(pg_temp.adds_up(7, 158) and (select count(*) = 2 and sum(delta) = 158 from casino_ledger where user_id = pg_temp.u(7) and note->>'what' = 'take down'), 'through the ledger, each once');
call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(7) = 158 and (select count(*) from casino_ledger where user_id = pg_temp.u(7)) = 3, 'a second look finds nothing');
--    now he loses it: one 1,000, once
do $$ begin perform public.casino_apply(pg_temp.u(7), 'slots', -158, '{}'); end $$;
call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(7) = 1000 and pg_temp.reloads(7) = 1, 'truly out: one reload');

-- 2. A line bet with a point can't be taken down by anybody: the dealer rolls it out, win or lose. Its odds come down.
do $$
declare i int; wins int := 0; losses int := 0;
begin
  for i in 1..40 loop
    perform pg_temp.member(8, 30);
    perform public.casino_craps_resolve(pg_temp.u(8), '[{"kind":"pass","amount":10}]', 2, 2);
    perform public.casino_craps_resolve(pg_temp.u(8), '[{"kind":"odds","target":"pass","amount":20}]', 1, 1);
    perform pg_temp.check(pg_temp.bal(8) = 0 and pg_temp.rid(8) = 30, 'all in on the line');
    perform pg_temp.away(8, 31);
    perform public.casino_forgotten();
    perform pg_temp.check(pg_temp.rid(8) = 0 and pg_temp.adds_up(8, 30), 'settled');
    perform pg_temp.check((select coalesce(sum(delta), 0) from casino_ledger where user_id = pg_temp.u(8) and note->>'what' = 'take down') = 20, 'only the odds came down');
    if pg_temp.bal(8) = 40 then wins := wins + 1; elsif pg_temp.bal(8) = 20 then losses := losses + 1;
    else raise exception 'FAIL: a line bet was handed back: %', pg_temp.bal(8); end if;
  end loop;
  perform pg_temp.check(wins > 0 and losses > 5, format('real dice: %s won, %s lost', wins, losses));
end $$;

-- 3. A solo blackjack hand left in the middle is stood on, and pays or loses like any other. While he's looking at it, it waits.
do $$
declare i int; b bigint;
begin
  for i in 1..25 loop
    perform pg_temp.member(9, 500);
    perform pg_temp.me(9);
    perform public.casino_sit('blackjack', true);
    perform public.casino_bj_bet(500);
    continue when pg_temp.rid(9) = 0;                        -- a blackjack: over already
    perform pg_temp.check(pg_temp.bal(9) = 0, 'all in');
    perform pg_temp.away(9, 10); perform public.casino_forgotten();
    perform pg_temp.check(pg_temp.bal(9) = 0 and pg_temp.rid(9) = 500, 'a live hand is left alone');
    perform pg_temp.away(9, 31); perform public.casino_forgotten();
    b := pg_temp.bal(9);
    perform pg_temp.check(pg_temp.rid(9) = 0 and b in (0, 500, 1000, 1250) and pg_temp.adds_up(9, 500), format('stood on and settled: %s', b));
  end loop;
end $$;

-- 4. A hold'em stack at a table with bots: he's stood up and what he has left comes back. All in, the hand plays out first.
select pg_temp.member(10, 1000);
select pg_temp.me(10);
select public.casino_holdem_solo(2, 1000);
select pg_temp.check(pg_temp.bal(10) = 0 and pg_temp.rid(10) > 0, 'bought in with everything');
select pg_temp.away(10, 31);
do $$ declare was bigint := pg_temp.rid(10); begin
  perform public.casino_forgotten();
  perform pg_temp.check(pg_temp.rid(10) = 0 and pg_temp.bal(10) between 1 and was and pg_temp.adds_up(10, 1000), format('stack back: had %s, got %s', was, pg_temp.bal(10)));
end $$;
select pg_temp.check(not exists (select 1 from casino_seats where user_id = pg_temp.u(10) and left_at is null) and pg_temp.reloads(10) = 0, 'up from the table, no reload');

-- 4b. All in and gone: the hand is never folded for him, and what it leaves comes to his wallet once it's over.
do $$
declare i int; k int; allin int := 0; pid bigint;
begin
  for i in 1..12 loop
    perform pg_temp.member(10, 400);
    perform pg_temp.me(10);
    perform public.casino_holdem_solo(1, 400);
    for k in 1..20 loop                                       -- the bot first, until it's his turn
      exit when exists (select 1 from casino_holdem_tables h join casino_seats s on s.table_id = h.table_id and s.seat = h.to_act where s.user_id = pg_temp.u(10) and s.left_at is null);
      update casino_tables set phase_at = now() - interval '1 second' where id = (select table_id from casino_seats where user_id = pg_temp.u(10) and left_at is null);
      perform public.casino_holdem_state();
    end loop;
    begin perform public.casino_holdem_act('allin'); exception when others then continue; end;
    select p.id into pid from casino_holdem_nl_players p join casino_seats s on s.id = p.seat_id where s.user_id = pg_temp.u(10) and s.left_at is null and p.allin and p.in_hand;
    continue when pid is null or pg_temp.rid(10) = 0;
    allin := allin + 1;
    perform pg_temp.away(10, 31);
    for k in 1..30 loop                                       -- the minutes go by
      perform public.casino_forgotten();
      perform pg_temp.check(not exists (select 1 from casino_holdem_nl_players where id = pid and folded), 'an all-in hand is never folded');
      exit when pg_temp.rid(10) = 0;
      update casino_tables set phase_at = now() - interval '1 second' where id = (select table_id from casino_seats where user_id = pg_temp.u(10) and left_at is null);
    end loop;
    perform pg_temp.check(pg_temp.rid(10) = 0 and pg_temp.adds_up(10, 400) and pg_temp.bal(10) >= 0, 'played out and paid');
  end loop;
  raise notice 'all in and gone: % hands', allin;
  perform pg_temp.check(allin > 0, 'the all-in case happened');
end $$;

-- 5. Bets on a solo race that was never started come back; two bets, both of them, once.
select pg_temp.member(11, 300);
select pg_temp.me(11);
select public.casino_sit('race', true);
select public.casino_race_add_bet('win', array[1], 100);
select public.casino_race_add_bet('win', array[2], 200);
select pg_temp.check(pg_temp.bal(11) = 0 and pg_temp.rid(11) = 300, 'both bets down');
select pg_temp.away(11, 31); call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(11) = 300 and pg_temp.rid(11) = 0 and pg_temp.adds_up(11, 300) and pg_temp.reloads(11) = 0, format('race bets back: %s', pg_temp.bal(11)));

-- 6. Video poker: a dealt hand is played as it lies, a win waiting is collected, a double up already started is played.
do $$
declare royal int[] := array[0, 9, 10, 11, 12]; junk int[] := array[1, 16, 31, 46, 8]; d int[]; x int[]; ph text;
begin
  foreach ph in array array['junk', 'win', 'won', 'double'] loop
    x := case when ph = 'junk' then junk else array[9, 22, 1, 16, 31] end;     -- nothing / a pair of jacks or tens
    if ph <> 'junk' then x := array[10, 23, 1, 16, 31]; end if;                -- a pair of jacks
    d := x || array(select c from generate_series(0, 51) c where not c = any (x));
    perform pg_temp.member(12, 50);
    perform public.casino_vpx_start(pg_temp.u(12), 'job', 5, 10, d);
    if ph in ('won', 'double') then perform public.casino_vpx_finish(pg_temp.u(12), '{0,1,2,3,4}'); end if;
    if ph = 'double' then perform public.casino_vpx_double_start(pg_temp.u(12), null); end if;
    perform pg_temp.check(pg_temp.bal(12) = 0 and pg_temp.rid(12) = 50, ph || ': in play');
    perform pg_temp.away(12, 31); perform public.casino_forgotten();
    perform pg_temp.check(pg_temp.rid(12) = 0 and pg_temp.adds_up(12, 50), ph || ': settled');
    perform pg_temp.check(case ph when 'junk' then pg_temp.bal(12) = 0 when 'double' then pg_temp.bal(12) in (0, 50, 100) else pg_temp.bal(12) = 50 end,
      format('%s: %s', ph, pg_temp.bal(12)));
  end loop;
end $$;

-- 6b. The rocket lands by its own clock, and a story is left with what he had; before his first move the first one is made for him.
do $$
declare g text; i int; r casino_rounds;
begin
  perform pg_temp.member(12, 100);
  perform public.casino_rocket_start(pg_temp.u(12), 100, 101, 0);
  update casino_rounds set state = state || jsonb_build_object('lift', now() - interval '1 hour') where user_id = pg_temp.u(12) and status = 'open';
  perform pg_temp.away(12, 31); perform public.casino_forgotten();
  perform pg_temp.check(pg_temp.rid(12) = 0 and pg_temp.adds_up(12, 100), 'rocket down');
  foreach g in array array['hunt', 'caper'] loop
    for i in 1..6 loop
      perform pg_temp.member(12, 0);
      insert into casino_rounds (user_id, game, bet, state) values (pg_temp.u(12), g, 100, jsonb_build_object('step', 0, 'leg', 1, 'scene', casino_story_book()->g->>'first', 'm', '1', 'gear', '[]'::jsonb,
        'lost', '[]'::jsonb, 'seen', '[]'::jsonb, 'signs', '[]'::jsonb, 'path', '[]'::jsonb, 'twist', (select min(x) from jsonb_object_keys(casino_story_book()->g->'twists') x))) returning * into r;
      perform pg_temp.away(12, 31); perform public.casino_forgotten();
      perform pg_temp.check((select status = 'done' and payout = pg_temp.bal(12) from casino_rounds where id = r.id), g || ': over, and paid what it was worth');
      perform pg_temp.check((select jsonb_array_length(state->'path') = 1 from casino_rounds where id = r.id), g || ': one move made, no free way out');
    end loop;
  end loop;
end $$;

-- 7. Whoever isn't broke, isn't in a club, or is under arrest keeps his bets where they are. So do open sports bets.
select pg_temp.member(7, 200);
select public.casino_craps_resolve(pg_temp.u(7), '[{"kind":"place","num":5,"amount":80}]', 1, 3);
select pg_temp.away(7, 600); call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(7) = 120 and pg_temp.rid(7) = 80, 'with chips in his wallet his bets stay up');
select pg_temp.member(7, 80);
update casino_vip set club_at = null where user_id = pg_temp.u(7);
select public.casino_craps_resolve(pg_temp.u(7), '[{"kind":"place","num":5,"amount":80}]', 1, 3);
select pg_temp.away(7, 600); call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(7) = 0 and pg_temp.rid(7) = 80, 'not a member: as before');
select pg_temp.member(7, 80);
select public.casino_craps_resolve(pg_temp.u(7), '[{"kind":"place","num":5,"amount":80}]', 1, 3);
insert into casino_ledger (user_id, game, delta, balance_after, note) values (pg_temp.u(7), 'seizure', -1, 0, '{}');
select pg_temp.away(7, 600); call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(7) = 0 and pg_temp.rid(7) = 80, 'in custody: nothing moves');

-- 8. Old craps bets come back while a hand is live, and the 1,000 still waits for that hand.
do $$
begin
  loop
    perform pg_temp.member(8, 580);
    perform public.casino_craps_resolve(pg_temp.u(8), '[{"kind":"place","num":5,"amount":80}]', 1, 3);
    perform pg_temp.away(8, 40);
    perform pg_temp.me(8);
    perform public.casino_sit('blackjack', true);
    perform public.casino_bj_bet(500);
    exit when pg_temp.rid(8) = 580;
  end loop;
end $$;
call public.casino_minute_tick();
select pg_temp.check(pg_temp.bal(8) = 80 and pg_temp.rid(8) = 500 and pg_temp.reloads(8) = 0, format('hand untouched, craps back: %s riding %s', pg_temp.bal(8), pg_temp.rid(8)));

-- 8b. He comes back just then (his own bet holds the wallet): the job steps aside and he isn't kept waiting.
create extension if not exists dblink;
select pg_temp.member(11, 80);
select public.casino_craps_resolve(pg_temp.u(11), '[{"kind":"place","num":5,"amount":80}]', 1, 3);
select pg_temp.away(11, 31);
select dblink_connect('him', format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()));
select dblink_exec('him', 'begin');
select * from dblink('him', format('select 1 from public.casino_wallets where user_id = %L for update', pg_temp.u(11))) x(a int);
select public.casino_forgotten();
select pg_temp.check(pg_temp.rid(11) = 80 and pg_temp.bal(11) = 0, 'he has the table: nothing touched');
select dblink_exec('him', 'commit');
select casino_test.as_user(null);
select public.casino_forgotten() as n \gset
select pg_temp.check(pg_temp.bal(11) = 80 and pg_temp.rid(11) = 0 and pg_temp.adds_up(11, 80), format('next minute it is done, once: %s settled, balance %s, riding %s', :n, pg_temp.bal(11), pg_temp.rid(11)));
select pg_temp.check(current_setting('lock_timeout') = '0' and coalesce(current_setting('request.jwt.claim.sub', true), '') = '', 'no setting left behind');

-- 9. Nobody can call it, and it leaves nobody signed in.
select pg_temp.check(not has_function_privilege('authenticated', 'public.casino_forgotten()', 'execute') and not has_function_privilege('anon', 'public.casino_forgotten_settle(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.casino_forgotten_settle(uuid)', 'execute'), 'internal only');
