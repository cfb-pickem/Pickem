-- Cashing out a bet on our own playoffs (20261225000000_casino_cash_out.sql). Run: tools/casino/run.sh cash_title
-- The setup is playoff_odds.test.sql's: contenders 2, 5, 7, 8; 1 and 4 are out.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
create or replace function pg_temp.uid(team int) returns uuid language sql as $$ select user_id from public.teams where team_id = team $$;
create or replace function pg_temp.bal(team int) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = pg_temp.uid(team) $$;
create or replace function pg_temp.st(team int default 1) returns jsonb language plpgsql as $$ declare r jsonb;
begin perform casino_test.as_user(pg_temp.uid(team)); set local role authenticated; r := public.casino_title_state(); reset role; return r; end $$;
create or replace function pg_temp.bet(team int, pick int, stake bigint) returns bigint language plpgsql as $$ declare r jsonb; q int;
begin select (x->>'price')::int into q from jsonb_array_elements(pg_temp.st()->'field') x where x->>'id' = pick::text;
  perform casino_test.as_user(pg_temp.uid(team)); set local role authenticated; r := public.casino_title_bet(pick, q, stake, gen_random_uuid()); reset role;
  if not (r->>'ok')::boolean then raise exception 'FAIL: bet %', r; end if; return (r->'ticket'->>'id')::bigint; end $$;
create or replace function pg_temp.out(team int, t bigint, amt bigint, k uuid default gen_random_uuid()) returns jsonb language plpgsql as $$ declare r jsonb;
begin perform casino_test.as_user(pg_temp.uid(team)); set local role authenticated; r := public.casino_cash_out(t, amt, k); reset role; return r; end $$;
create or replace function pg_temp.v(t bigint) returns text language sql as $$ select coalesce(offer::text, why) from public.casino_cash_value(t, clock_timestamp()) $$;
create or replace function pg_temp.ct(i interval) returns text language sql as $$ select to_char((now() + i) at time zone 'America/Chicago', 'YYYY-MM-DD"T"HH24:MI:SS') $$;
create or replace function pg_temp.pass(i interval) returns void language sql as $$ update public.casino_title set facts_at = facts_at - i, champs_at = champs_at - i, paid_at = paid_at - i $$;
create or replace function pg_temp.settle() returns void language plpgsql as $$ begin perform public.casino_title_tick(); perform pg_temp.pass('6 minutes'); perform public.casino_title_tick(); end $$;
create or replace function pg_temp.game(id int, i interval, win text default null, wk int default 16) returns void language sql as $$
  insert into public.all_games ("GameId", cfb_season, week, picked, tiebreaker, "Start (CT)", "Home", "Away", line, winner, "Status")
  values (id, 2026, wk, true, false, pg_temp.ct(i), 'H' || id, 'A' || id, -3.5, win, case when win is null then '' else 'final' end) $$;
create or replace function pg_temp.pick(team int, game int, side text) returns void language sql as $$
  insert into public.picks (team_id, game_id, week, pick, jackpot) values (team, game, 16, side, false) on conflict (team_id, game_id) do update set pick = excluded.pick $$;

insert into public.playoffs values (2026, 7, 3, 'auto'), (2026, 8, 4, 'auto');
insert into public.playoff_autopilot values (2026, false);
do $$ declare t int; begin foreach t in array array[1, 4, 2, 5, 7, 8] loop
  perform casino_test.as_user(pg_temp.uid(t)); set local role authenticated; perform public.casino_enter(); reset role; end loop; end $$;
update public.casino_sports_cfg set enabled = true; update public.casino_title_cfg set enabled = true; update public.casino_cash_cfg set enabled = true;
select pg_temp.game(i, '-40 days', 'H' || i, 10) from generate_series(1001, 1003) i;
select pg_temp.pick(2, i, 'H' || i) from generate_series(1001, 1003) i; select pg_temp.pick(5, i, 'H' || i) from generate_series(1001, 1002) i;
select pg_temp.game(i, '-5 days', 'H' || i) from generate_series(2001, 2004) i;
select pg_temp.pick(t, i, case when t in (2, 5) or i = 2001 then 'H' else 'A' end || i) from generate_series(2001, 2004) i, unnest(array[2, 5, 7, 8]) t;
select pg_temp.pick(7, 1001, 'H1001'); select pg_temp.pick(8, 1001, 'H1001');
select pg_temp.pick(t, 2004, 'A2004') from unnest(array[2, 5]) t; select pg_temp.pick(7, 2002, 'H2002');
select pg_temp.game(i, '7 days', wk => 18) from generate_series(3001, 3003) i;
select pg_temp.settle();

-- ---------- the amount: the chance everybody sees, less the cut. At once, it always costs something.
create temp table k as select p, pg_temp.bet(1, p, 1000) as t from unnest(array[2, 5, 7]) p;
create or replace function pg_temp.t(pick int) returns bigint language sql as $$ select t from k where p = pick $$;
select pg_temp.check(pg_temp.v(t)::int between 600 and 960, 'at once it costs something: ' || pg_temp.v(t)) from k;
select pg_temp.eq(offer, floor(1000 * public.casino_cash_odds(b.price) * ((x->>'p')::numeric - 0.04 * sqrt((x->>'p')::numeric * (1 - (x->>'p')::numeric))))::bigint, 'chance less the cut')
  from k join public.casino_future_bets b on b.ticket_id = k.t, lateral public.casino_cash_value(k.t, clock_timestamp()) v,
       lateral (select jsonb_build_object('p', (public.casino_title_odds(public.casino_title_input(2026))->'p'->>(k.p::text))) as x) y;

-- ---------- hidden picks change nothing about the amount, whoever holds the ticket
create temp table h as select pg_temp.bet(2, 2, 1000) as t;
create temp table seen as select 0 as n, pg_temp.v(t) as v from h union all select 0, pg_temp.v(t) from k;
select pg_temp.pick(2, i, 'A' || i) from generate_series(3001, 3003) i; insert into seen select 1, pg_temp.v(t) from h union all select 1, pg_temp.v(t) from k;
select pg_temp.pick(t, i, 'H' || i) from unnest(array[2, 5, 7, 8]) t, generate_series(3001, 3003) i; insert into seen select 2, pg_temp.v(t) from h union all select 2, pg_temp.v(t) from k;
select pg_temp.eq((select count(distinct x)::int from (select string_agg(v, ' ') as x from seen group by n) y), 1, 'the same amounts whatever is hidden');

-- ---------- paid on the spot, once
select pg_temp.bal(1) as m, pg_temp.v(pg_temp.t(2)) as amt, gen_random_uuid() as key \gset
select pg_temp.eq(pg_temp.out(1, pg_temp.t(2), :amt + 1)->>'why', 'moved', 'not a Buck more');
select pg_temp.eq(pg_temp.out(1, pg_temp.t(2), :amt, :'key') #>> '{ask,outcome}', 'paid', 'paid');
select pg_temp.eq(pg_temp.out(1, pg_temp.t(2), :amt, :'key') #>> '{ask,outcome}', 'paid', 'a double tap hears the same');
select pg_temp.eq(pg_temp.out(1, pg_temp.t(2), :amt)->>'why', 'settled', 'another phone is too late');
select pg_temp.eq(pg_temp.bal(1), (:m + :amt)::bigint, 'one payment, exactly');
select pg_temp.eq((select status || ' ' || payout from public.casino_sports_tickets where id = pg_temp.t(2)), 'cashed ' || :amt, 'closed');

-- ---------- shut exactly when the market is
select pg_temp.game(4001, '9 minutes'); select pg_temp.eq(pg_temp.v(pg_temp.t(5)), 'kickoff', 'about to start');
select pg_temp.eq(pg_temp.out(1, pg_temp.t(5), 1)->>'why', 'kickoff', 'refused');
update public.all_games set "Start (CT)" = pg_temp.ct('-1 hour') where "GameId" = 4001;
select pg_temp.pick(5, 4001, 'H4001'); select pg_temp.check(pg_temp.v(pg_temp.t(5)) in ('playing', 'kickoff'), 'being played, picks out: ' || pg_temp.v(pg_temp.t(5)));
update public.all_games set winner = 'H4001', "Status" = 'final' where "GameId" = 4001;
select pg_temp.eq(pg_temp.v(pg_temp.t(5)), 'updating', 'a result the price hasn''t settled on');
select public.casino_title_tick(); select pg_temp.eq(pg_temp.v(pg_temp.t(5)), 'updating', 'for five minutes');
select pg_temp.pass('6 minutes'); select public.casino_title_tick(); select pg_temp.check(pg_temp.v(pg_temp.t(5))::int > 0, 'then open again');
update public.casino_title_cfg set enabled = false; select pg_temp.eq(pg_temp.v(pg_temp.t(5)), 'off', 'its switch'); update public.casino_title_cfg set enabled = true;

-- ---------- when it's over, the cashed ticket gets nothing more and nobody is told it's unpaid
update public.all_games set winner = "Home", "Status" = 'final', "Start (CT)" = pg_temp.ct('-40 days') where week > 15;
select public.casino_title_tick(); select pg_temp.eq(pg_temp.v(pg_temp.t(5)), 'decided', 'decided');
select pg_temp.bal(1) as m2 \gset
select pg_temp.pass('49 hours'); update public.casino_title set tick_at = now(); select public.casino_title_tick(); select public.casino_title_tick();
select pg_temp.eq((select status from public.casino_sports_tickets where id = pg_temp.t(2)), 'cashed', 'still cashed');
select pg_temp.eq((select count(*)::int from public.casino_sports_tickets t where t.status = 'open'), 0, 'the rest is paid');
select pg_temp.eq(pg_temp.bal(1) - :m2::bigint, (select coalesce(sum(payout), 0)::bigint from public.casino_sports_tickets where user_id = pg_temp.uid(1) and status <> 'cashed'), 'and only the rest');
select pg_temp.pass('20 minutes'); select pg_temp.check(not exists (select 1 from unnest(public.casino_title_problems()) p where p like '%not paid%'), 'no false alarm');
select pg_temp.eq((public.casino_cash_health()->>'wrong')::int, 0, 'health');
