-- Midnight in Aruba New Year's Eve bonus (20261213160000). Run: tools/casino/run.sh nye
--   1. the window: 22:00 to 22:30 America/Chicago on 2026-12-31, nothing outside it
--   2. once per player: a second claim pays nothing; another player still can
--   3. league members only (casino_require_loser), anon can't call it
--   4. the house giveaway budget covers it: player / day caps refuse it (nothing used up),
--      it counts against the budget, it is never exempt, the ledger guard backstops it
--   5. concurrency (dblink): a double tap pays once
--   6. the feed tags it 'nye', and grants
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.books() returns void language plpgsql as $$
begin
  perform pg_temp.check(not exists (
    select 1 from public.casino_wallets w
     where w.balance < 0 or w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)),
    'wallets = ledger sums');
end $$;
-- Chicago wall time -> instant
create or replace function pg_temp.ct(ts text) returns timestamptz language sql as $$
  select ts::timestamp at time zone 'America/Chicago' $$;
create or replace function pg_temp.claim(u uuid, at text) returns jsonb language sql as $$
  select public.casino_nye_claim_core(u, pg_temp.ct(at)) $$;
create or replace function pg_temp.nyes(u uuid) returns bigint language sql as $$
  select count(*) from public.casino_ledger where user_id = u and game = 'promo' and note->>'kind' = 'nye' $$;

-- L = Loser, L2 = Loser 2, P = Seeded, C = commissioner, N = no team, 7..a = more losers
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select casino_test.as_user('22222222-2222-2222-2222-222222222222'); select public.casino_enter();
select casino_test.as_user('66666666-6666-6666-6666-666666666666'); select public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-000000000007'); select public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-000000000008'); select public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-00000000000a'); select public.casino_enter();
reset role;

-- ---------- 1. the window ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; w record; r jsonb; b0 bigint;
begin
  select * into w from public.casino_nye_window();
  perform pg_temp.check(w.yr = 2026, 'year from config');
  perform pg_temp.check(w.opens_at = '2027-01-01 04:00:00+00', 'opens 22:00 CT = midnight in Aruba (UTC-4): ' || w.opens_at);
  perform pg_temp.check(w.closes_at = '2027-01-01 04:30:00+00', 'closes 22:30 CT: ' || w.closes_at);
  b0 := pg_temp.bal(L);
  r := pg_temp.claim(L, '2026-12-31 21:59:59');
  perform pg_temp.check(not (r->>'ok')::boolean and r->>'reason' = 'early' and not (r->>'open')::boolean, '21:59:59 is early: ' || r::text);
  r := pg_temp.claim(L, '2026-12-30 22:10');
  perform pg_temp.check(r->>'reason' = 'early', 'the night before is early');
  r := pg_temp.claim(L, '2026-12-31 22:30');
  perform pg_temp.check(not (r->>'ok')::boolean and r->>'reason' = 'late', '22:30:00 is late: ' || r::text);
  r := pg_temp.claim(L, '2027-01-01 12:00');
  perform pg_temp.check(r->>'reason' = 'late', 'New Year''s Day is late');
  r := pg_temp.claim(L, '2027-12-31 22:10');
  perform pg_temp.check(r->>'reason' = 'late', 'next year is not configured');
  perform pg_temp.check(pg_temp.bal(L) = b0 and pg_temp.nyes(L) = 0, 'nothing paid outside the window');
  perform pg_temp.check(not exists (select 1 from public.casino_nye_claims where user_id = L), 'no claim used up outside the window');
  r := pg_temp.claim(L, '2026-12-31 22:00');
  perform pg_temp.check((r->>'ok')::boolean and (r->>'paid')::bigint = 2027 and (r->>'open')::boolean, '22:00:00 pays 2,027: ' || r::text);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 2027 and (r->>'balance')::bigint = b0 + 2027, 'wallet +2,027');
  perform pg_temp.check(r->>'message' like 'Happy New Year from Aruba!%2,027%', 'message: ' || (r->>'message'));
  perform pg_temp.check((select note->>'what' from public.casino_ledger where user_id = L and game = 'promo') = 'Midnight in Aruba', 'ledger note');
  perform pg_temp.check((r->>'claimed')::boolean, 'claimed now');
  r := pg_temp.claim('44444444-4444-4444-4444-444444444444', '2026-12-31 22:29:59');
  perform pg_temp.check((r->>'paid')::bigint = 2027, '22:29:59 still pays');
  perform pg_temp.books();
end $$;
select 'nye window: passed';

-- ---------- 2. once per player ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; r jsonb; b0 bigint := pg_temp.bal(L);
begin
  r := pg_temp.claim(L, '2026-12-31 22:15');
  perform pg_temp.check((r->>'already')::boolean and r->>'paid' = '2027' and (r->>'claimed')::boolean, 'second claim: already: ' || r::text);
  perform pg_temp.check(pg_temp.bal(L) = b0 and pg_temp.nyes(L) = 1, 'second claim moved no chips');
  r := pg_temp.claim('a0000000-0000-0000-0000-000000000007', '2026-12-31 22:15');
  perform pg_temp.check((r->>'paid')::bigint = 2027, 'another member still gets theirs');
end $$;
select 'nye once: passed';

-- ---------- 3. members only ----------
set role authenticated;
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check(pg_temp.err('public.casino_nye_claim()') like '%league members only%', 'no team, no bonus');
select pg_temp.check(pg_temp.err('public.casino_nye()') like '%league members only%', 'no team, no view');
select casino_test.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.check(pg_temp.err('public.casino_nye_claim()') like '%league members only%', 'exhibition-only owner refused');
-- a member through the API today (not New Year's Eve): the view answers, the claim is early
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check(not (public.casino_nye()->>'open')::boolean and not (public.casino_nye()->>'claimed')::boolean, 'API view: closed today');
select pg_temp.check((public.casino_nye_claim()->>'reason') = 'early', 'API claim today: early');
reset role;
do $$ begin
  perform pg_temp.check(pg_temp.nyes('22222222-2222-2222-2222-222222222222') = 0, 'nothing paid through the API today');
  perform pg_temp.check(not has_function_privilege('anon', 'public.casino_nye_claim()', 'execute'), 'anon can''t claim');
  perform pg_temp.check(not has_function_privilege('anon', 'public.casino_nye()', 'execute'), 'anon can''t look');
end $$;
select 'nye members: passed';

-- ---------- 4. the giveaway budget ----------
do $$
declare P uuid := '22222222-2222-2222-2222-222222222222'; C uuid := '66666666-6666-6666-6666-666666666666';
        r jsonb; b0 bigint; left0 bigint; e text;
begin
  perform pg_temp.check(not public.casino_giveaway_exempt('promo', '{"kind": "nye", "what": "Midnight in Aruba", "year": 2026}'), 'never exempt');
  -- player cap: refused with the casino's line, nothing used up
  update public.casino_giveaway_cfg set value = 2026 where key = 'player_day_cap';
  b0 := pg_temp.bal(P);
  r := pg_temp.claim(P, '2026-12-31 22:05');
  perform pg_temp.check(not (r->>'ok')::boolean and r->>'reason' = 'tapped_out', 'player cap: tapped out: ' || r::text);
  perform pg_temp.check(r->>'message' = 'Picky''s out of free chips for tonight. The bubbly is gone. Happy New Year anyway.', 'no "back tomorrow": the window is tonight only');
  perform pg_temp.check(pg_temp.bal(P) = b0 and not (r->>'claimed')::boolean, 'no chips, claim not used up');
  -- it counts against the house budget (player cap lifted so the house day cap is what binds)
  update public.casino_giveaway_cfg set value = 1000000 where key = 'player_day_cap';
  left0 := public.casino_giveaway_left(C);
  r := pg_temp.claim(P, '2026-12-31 22:06');
  perform pg_temp.check((r->>'paid')::bigint = 2027, 'budget back: the same player can claim now');
  perform pg_temp.check(public.casino_giveaway_left(C) = left0 - 2027, 'house budget spent by exactly 2,027');
  update public.casino_giveaway_cfg set value = 25000 where key = 'player_day_cap';
  perform pg_temp.check((select coalesce(sum(delta), 0) from public.casino_ledger where game in ('promo', 'daily', 'bowl') and delta > 0)
    = 4 * 2027, 'four claims so far, all in the budgeted ledger games');
  -- house day cap: exactly enough for one more, then tapped out for the next
  update public.casino_giveaway_cfg set value = 4 * 2027 + 2027 where key = 'day_cap';
  r := pg_temp.claim(C, '2026-12-31 22:07');
  perform pg_temp.check((r->>'paid')::bigint = 2027, 'last of the day cap pays');
  r := pg_temp.claim('a0000000-0000-0000-0000-000000000008', '2026-12-31 22:08');
  perform pg_temp.check(r->>'reason' = 'tapped_out', 'day cap spent: tapped out');
  -- the hard backstop: a raw NYE ledger row past the cap is refused by the guard
  e := pg_temp.err(format($f$public.casino_apply(%L, 'promo', 2027, '{"kind": "nye"}')$f$, 'a0000000-0000-0000-0000-000000000008'::uuid));
  perform pg_temp.check(e like '%tapped out%', 'guard refuses an NYE row past the cap: ' || coalesce(e, 'it paid'));
  update public.casino_giveaway_cfg set value = 50000 where key = 'day_cap';
  perform pg_temp.books();
end $$;
select 'nye budget: passed';

-- ---------- 5. concurrency ----------
create or replace function casino_test.race(p_uid uuid, p_sql text, p_hold float8 default 0.5)
returns jsonb language plpgsql as $$
declare res jsonb;
begin
  perform casino_test.as_user(p_uid);
  begin
    execute p_sql into res;
  exception when raise_exception then
    return jsonb_build_object('ok', false, 'err', sqlerrm);
  end;
  perform pg_sleep(p_hold);
  return jsonb_build_object('ok', true, 'res', res);
end $$;
create or replace function pg_temp.conn() returns text language sql as $$
  select format('host=%s port=%s dbname=%s user=postgres',
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database())
$$;
create or replace function pg_temp.pair(ua uuid, p_a text, ub uuid, p_b text) returns jsonb language plpgsql as $$
declare ra jsonb; rb jsonb;
begin
  perform dblink_connect('ca', pg_temp.conn());
  perform dblink_connect('cb', pg_temp.conn());
  perform dblink_send_query('ca', format('select casino_test.race(%L, %L)::text', ua, p_a));
  perform pg_sleep(0.15);
  perform dblink_send_query('cb', format('select casino_test.race(%L, %L)::text', ub, p_b));
  select x::jsonb into ra from dblink_get_result('ca') as t(x text);
  perform * from dblink_get_result('ca') as t(x text);
  select x::jsonb into rb from dblink_get_result('cb') as t(x text);
  perform * from dblink_get_result('cb') as t(x text);
  perform dblink_disconnect('ca');
  perform dblink_disconnect('cb');
  return jsonb_build_array(ra, rb);
end $$;

create temp table t_b0 as select pg_temp.bal('a0000000-0000-0000-0000-00000000000a') as b0;
create temp table t_r1 as select pg_temp.pair(
  'a0000000-0000-0000-0000-00000000000a', $q$select public.casino_nye_claim_core('a0000000-0000-0000-0000-00000000000a', '2027-01-01 04:10:00+00')$q$,
  'a0000000-0000-0000-0000-00000000000a', $q$select public.casino_nye_claim_core('a0000000-0000-0000-0000-00000000000a', '2027-01-01 04:10:00+00')$q$) as r;
do $$
declare U uuid := 'a0000000-0000-0000-0000-00000000000a'; b0 bigint := (select b0 from t_b0); r jsonb := (select r from t_r1);
begin
  perform pg_temp.check((r->0->>'ok')::boolean and (r->1->>'ok')::boolean, 'both taps answered: ' || r::text);
  perform pg_temp.check(pg_temp.bal(U) = b0 + 2027, 'double tap paid once: ' || (pg_temp.bal(U) - b0));
  perform pg_temp.check(pg_temp.nyes(U) = 1, 'one ledger row');
  perform pg_temp.check(((r->0->'res'->>'already')::boolean) <> ((r->1->'res'->>'already')::boolean), 'one paid, one "already": ' || r::text);
  perform pg_temp.books();
end $$;
select 'nye concurrency: passed';

-- ---------- 6. feed + grants ----------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((select count(*) from jsonb_array_elements(public.casino_feed()) x where x->>'kind' = 'nye' and x->>'game' = 'promo') >= 1,
  'feed tags the NYE rows');
select pg_temp.check((select count(*) from jsonb_array_elements(public.casino_feed()) x where x->>'game' = 'welcome' and x->'kind' = 'null'::jsonb) >= 1,
  'other feed rows carry no kind');
reset role;
do $$
begin
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_nye()', 'execute'), 'members can read the window');
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_nye_claim()', 'execute'), 'members can claim');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_nye_claim_core(uuid, timestamptz)', 'execute'), 'core is internal');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_nye_view(uuid, timestamptz)', 'execute'), 'view is internal');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_nye_window()', 'execute'), 'window is internal');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_nye_claims', 'insert'), 'no direct claim rows');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_nye_claims', 'select'), 'claims are private');
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_feed()', 'execute'), 'feed still callable');
  perform pg_temp.check((select provolatile from pg_proc where proname = 'casino_nye_window') = 's', 'window reader is STABLE');
  perform pg_temp.check((select bool_and(prosecdef and proconfig::text like '%search_path=public%') from pg_proc
                          where proname like 'casino_nye%'), 'every nye function: security definer + search_path');
end $$;
select 'nye feed + grants: passed';
