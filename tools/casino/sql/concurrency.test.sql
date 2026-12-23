-- Concurrency: real parallel sessions (dblink) against the same database.
-- Run with tools/casino/run.sh concurrency. Any raised exception = FAIL.
--   1. Two players hit the Grand at the same moment: the second waits on the row
--      lock and wins the RESET meter; nobody collects the same pot twice.
--   2. Two bets push the Mini over its hidden hit point at once: one Mini win.
--   3. Double-submits: two spins on a 100-chip wallet, two draws on one video
--      poker hand, two hits on one blackjack hand, two craps rolls, two roulette
--      spins. Each settles exactly once and the books balance.
--   4. Reconnect mid-hand: a new session picks up the same blackjack hand.
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;

-- Helpers the other sessions call (pg_temp is per-session, so these live in casino_test).
-- Each runs the call, holds its transaction open a moment so the other session
-- has to queue behind its locks, and returns {ok, res | err, t0, t1}.
create or replace function casino_test.race(p_uid uuid, p_sql text, p_hold float8 default 0.5)
returns jsonb language plpgsql as $$
declare t0 timestamptz := clock_timestamp(); res jsonb; t1 timestamptz;
begin
  perform casino_test.as_user(p_uid);
  begin
    execute p_sql into res;
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'err', sqlerrm, 't0', t0, 't1', clock_timestamp());
  end;
  t1 := clock_timestamp();
  perform pg_sleep(p_hold);
  return jsonb_build_object('ok', true, 'res', res, 't0', t0, 't1', t1);
end $$;

create or replace function pg_temp.conn() returns text language sql as $$
  select format('host=%s port=%s dbname=%s user=postgres',
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database())
$$;

-- Run p_a in session a and, p_gap seconds later, p_b in session b. Returns [ra, rb].
create or replace function pg_temp.pair(ua uuid, p_a text, ub uuid, p_b text, p_gap float8 default 0.15)
returns jsonb language plpgsql as $$
declare ra jsonb; rb jsonb;
begin
  perform dblink_connect('ca', pg_temp.conn());
  perform dblink_connect('cb', pg_temp.conn());
  perform dblink_send_query('ca', format('select casino_test.race(%L, %L)::text', ua, p_a));
  perform pg_sleep(p_gap);
  perform dblink_send_query('cb', format('select casino_test.race(%L, %L)::text', ub, p_b));
  select x::jsonb into ra from dblink_get_result('ca') as t(x text);
  perform * from dblink_get_result('ca') as t(x text);
  select x::jsonb into rb from dblink_get_result('cb') as t(x text);
  perform * from dblink_get_result('cb') as t(x text);
  perform dblink_disconnect('ca');
  perform dblink_disconnect('cb');
  return jsonb_build_array(ra, rb);
end $$;

create or replace function pg_temp.books() returns void language plpgsql as $$
begin
  perform pg_temp.check(not exists (
    select 1 from public.casino_wallets w
     where w.balance < 0 or w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)),
    'wallets = ledger sums, none negative');
  perform pg_temp.check(not exists (select 1 from public.casino_jackpots where amount <> seeded + contributed - paid),
    'jackpot meters = seeded + contributed - paid');
  perform pg_temp.check((select coalesce(sum(delta), 0) from public.casino_ledger where game = 'jackpot')
    = (select coalesce(sum(amount), 0) from public.casino_jackpot_wins), 'jackpot ledger = jackpot wins');
  perform pg_temp.check((select coalesce(sum(paid), 0) from public.casino_jackpots)
    = (select coalesce(sum(amount), 0) from public.casino_jackpot_wins), 'meters paid = jackpot wins');
end $$;

-- Wallets (committed, so the other sessions see them).
select casino_test.as_user('11111111-1111-1111-1111-111111111111'), public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'), public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-000000000007'), public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-000000000008'), public.casino_enter();
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 1000000, null);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 1000000, null);
select public.casino_apply('a0000000-0000-0000-0000-000000000008', 'test', 1000000, null);

-- ---------- 1. two Grand winners at once ----------
create temp table r1 as select pg_temp.pair(
  '11111111-1111-1111-1111-111111111111', $q$select public.casino_jp_contribute('11111111-1111-1111-1111-111111111111', 'slots', 100, 'grand', 'crowns', 'tailgate')$q$,
  '44444444-4444-4444-4444-444444444444', $q$select public.casino_jp_contribute('44444444-4444-4444-4444-444444444444', 'slots', 100, 'grand', 'crowns', 'tailgate')$q$) as r;
do $$
declare r jsonb := (select r from r1); a jsonb := r->0; b jsonb := r->1; wa jsonb; wb jsonb;
begin
  perform pg_temp.check((a->>'ok')::boolean and (b->>'ok')::boolean, 'both award calls ran ' || r::text);
  select x into wa from jsonb_array_elements(a->'res') x where x->>'tier' = 'grand';
  select x into wb from jsonb_array_elements(b->'res') x where x->>'tier' = 'grand';
  perform pg_temp.check((wa->>'amount')::bigint = 500000 and (wb->>'amount')::bigint = 500000,
    'first takes the meter, second the reset: ' || wa::text || ' ' || wb::text);
  perform pg_temp.check((b->>'t1')::timestamptz >= (a->>'t1')::timestamptz + interval '0.3 seconds',
    'second winner waited on the first one''s lock');
  perform pg_temp.check((select count(*) from public.casino_jackpot_wins where tier = 'grand') = 2, 'two grand rows');
  perform pg_temp.check((select amount from public.casino_jackpots where tier = 'grand') = 500000.5, 'fractions carried: 500000.5');
  perform pg_temp.check((select hits from public.casino_jackpots where tier = 'grand') = 2, 'two hits');
  perform pg_temp.books();
end $$;

-- ---------- 2. two bets cross the Mini's hidden hit point together ----------
update public.casino_jackpots set hit_at = amount + 0.2 where tier = 'mini';
create temp table r2 as select pg_temp.pair(
  '11111111-1111-1111-1111-111111111111', $q$select public.casino_jp_contribute('11111111-1111-1111-1111-111111111111', 'slots', 100)$q$,
  '44444444-4444-4444-4444-444444444444', $q$select public.casino_jp_contribute('44444444-4444-4444-4444-444444444444', 'poker', 100)$q$) as r;
do $$
declare r jsonb := (select r from r2);
begin
  perform pg_temp.check(jsonb_array_length(r->0->'res') = 1 and r->0->'res'->0->>'tier' = 'mini', 'first bet wins the mini ' || r::text);
  perform pg_temp.check(jsonb_array_length(r->1->'res') = 0, 'second bet does not: the meter reset under it');
  perform pg_temp.check((select count(*) from public.casino_jackpot_wins where tier = 'mini') = 1, 'one mini');
  perform pg_temp.check((select amount < hit_at and hit_at <= must_hit_by from public.casino_jackpots where tier = 'mini'), 'mini re-armed under its cap');
  perform pg_temp.books();
end $$;

-- ---------- 3a. two spins on a 100-chip wallet ----------
select public.casino_apply('a0000000-0000-0000-0000-000000000007', 'test',
  100 - (select balance from public.casino_wallets where user_id = 'a0000000-0000-0000-0000-000000000007'), null);
create temp table r3 as select pg_temp.pair(
  'a0000000-0000-0000-0000-000000000007', $q$select public.casino_slot_spin('tailgate', 100)$q$,
  'a0000000-0000-0000-0000-000000000007', $q$select public.casino_slot_spin('tailgate', 100)$q$) as r;
do $$
-- on a busy machine the second one can get to the wallet first: a is the one that landed
declare r jsonb := (select case when (r->0->>'ok')::boolean then r else jsonb_build_array(r->1, r->0) end from r3); a jsonb := r->0; b jsonb := r->1;
begin
  perform pg_temp.check((a->>'ok')::boolean, 'first spin lands ' || a::text);
  if (b->>'ok')::boolean then
    perform pg_temp.check((a->'res'->>'payout')::bigint >= 100, 'second spin only if the first paid it back');
  else
    perform pg_temp.check(b->>'err' = 'casino: not enough Picky Bucks', 'second spin refused: ' || (b->>'err'));
  end if;
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = 'a0000000-0000-0000-0000-000000000007' and game = 'slots' and delta < 0)
    = case when (b->>'ok')::boolean then 2 else 1 end, 'one bet per landed spin');
  perform pg_temp.books();
end $$;

-- ---------- 3b. two draws on one video poker hand ----------
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_vpx_start('11111111-1111-1111-1111-111111111111', 'job', 5, 1, public.casino_shuffle(52));
create temp table r4 as select pg_temp.pair(
  '11111111-1111-1111-1111-111111111111', $q$select public.casino_vpx_draw('{0,1,2,3,4}')$q$,
  '11111111-1111-1111-1111-111111111111', $q$select public.casino_vpx_draw('{}')$q$) as r;
do $$
declare r jsonb := (select r from r4);
begin
  perform pg_temp.check((r->0->>'ok')::boolean, 'first draw lands');
  perform pg_temp.check(not (r->1->>'ok')::boolean and r->1->>'err' in ('casino: no hand in play', 'casino: already drawn'),
    'second draw refused: ' || (r->1)::text);
  perform pg_temp.check((select count(*) from public.casino_results where user_id = '11111111-1111-1111-1111-111111111111' and game = 'poker') <= 1,
    'one result row');
  perform pg_temp.books();
end $$;
select public.casino_vpx_collect_internal('11111111-1111-1111-1111-111111111111')
 where exists (select 1 from public.casino_rounds where user_id = '11111111-1111-1111-1111-111111111111' and game = 'poker' and status = 'open');

-- ---------- 3c. two hits on one blackjack hand: one after the other, never the same card twice ----------
select casino_test.as_user('44444444-4444-4444-4444-444444444444'), public.casino_sit('blackjack', true);
-- 2+3 vs T, hole 8, then 2, 2, 2 ...
select public.casino_bj_place('44444444-4444-4444-4444-444444444444', 100, array[1, 9, 2, 7, 14, 27, 40, 1, 9, 9]);
create temp table r5 as select pg_temp.pair(
  '44444444-4444-4444-4444-444444444444', $q$select public.casino_bj_act('hit')$q$,
  '44444444-4444-4444-4444-444444444444', $q$select public.casino_bj_act('hit')$q$) as r;
do $$
declare r jsonb := (select r from r5); v jsonb;
begin
  perform pg_temp.check((r->0->>'ok')::boolean and (r->1->>'ok')::boolean, 'both hits queue up ' || r::text);
  perform casino_test.as_user('44444444-4444-4444-4444-444444444444');
  v := public.casino_bj_state();
  perform pg_temp.check((select s->'hands'->0->'cards' from jsonb_array_elements(v->'seats') s where (s->>'me')::boolean)
    = '[1, 2, 14, 27]'::jsonb, 'two different cards, in shoe order: ' || v::text);
  perform pg_temp.check(public.casino_riding('44444444-4444-4444-4444-444444444444') = 100, 'still 100 riding');
end $$;

-- ---------- 4. reconnect mid-hand: a brand-new session sees the same hand and finishes it ----------
create temp table r6 as select pg_temp.pair(
  '44444444-4444-4444-4444-444444444444', $q$select public.casino_bj_state()$q$,
  '44444444-4444-4444-4444-444444444444', $q$select public.casino_bj_act('stand')$q$, 0.7) as r;
do $$
declare r jsonb := (select r from r6); v jsonb;
begin
  perform pg_temp.check(r->0->'res'->>'phase' = 'playing', 'new session sees the hand in play');
  perform pg_temp.check(r->1->'res'->>'phase' = 'betting', 'another new session finishes it');
  perform pg_temp.check(public.casino_riding('44444444-4444-4444-4444-444444444444') = 0, 'settled, nothing riding');
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = '44444444-4444-4444-4444-444444444444'
                          and note->>'kind' = 'payout' and (note->>'hand')::int = 1) <= 1, 'paid at most once');
  perform pg_temp.books();
end $$;

-- ---------- 3d. two craps rolls and two roulette spins at once ----------
create temp table r7 as select pg_temp.pair(
  'a0000000-0000-0000-0000-000000000008', $q$select public.casino_craps_roll('[{"kind": "field", "amount": 10}]')$q$,
  'a0000000-0000-0000-0000-000000000008', $q$select public.casino_craps_roll('[{"kind": "field", "amount": 10}]')$q$) as r;
create temp table r8 as select pg_temp.pair(
  'a0000000-0000-0000-0000-000000000008', $q$select public.casino_roulette_spin('european', '[{"kind": "red", "amount": 50}]')$q$,
  'a0000000-0000-0000-0000-000000000008', $q$select public.casino_roulette_spin('american', '[{"kind": "straight", "nums": [17], "amount": 5}]')$q$) as r;
do $$
declare r jsonb := (select r from r7); q jsonb := (select r8.r from r8); open_riding bigint;
begin
  perform pg_temp.check((r->0->>'ok')::boolean and (r->1->>'ok')::boolean, 'both craps rolls settle in turn ' || r::text);
  perform pg_temp.check((q->0->>'ok')::boolean and (q->1->>'ok')::boolean, 'both roulette spins settle in turn ' || q::text);
  perform pg_temp.check((select count(*) from public.casino_results where user_id = 'a0000000-0000-0000-0000-000000000008' and game = 'roulette') = 2,
    'two roulette results');
  select coalesce(sum(bet), 0) into open_riding from public.casino_rounds
   where user_id = 'a0000000-0000-0000-0000-000000000008' and status = 'open';
  perform pg_temp.check(public.casino_riding('a0000000-0000-0000-0000-000000000008') = open_riding, 'riding = open rounds');
  perform pg_temp.books();
end $$;

select 'concurrency: all passed';
