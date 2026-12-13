-- Daily login bonus + the house-wide giveaway budget (20261213071500). Run: tools/casino/run.sh daily
--   1. once per Chicago day: second claim pays nothing and answers the same
--   2. streak math: day n pays daily_n, day 7+ holds at daily_7, a missed day resets to 1
--   3. budget: player / day / week caps pause the login bonus (streak kept, 0 paid) and
--      refuse promo claims (offer stays claimable); apology top-ups are exempt
--   4. concurrency (dblink): a double tap pays once; two players racing for the last of the
--      day's budget: one paid, one paused
--   5. grants: only casino_daily / casino_daily_claim are callable from the API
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
create or replace function pg_temp.claim(u uuid) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user(u);
  set local role authenticated;
  r := public.casino_daily_claim();
  reset role;
  return r;
end $$;
create or replace function pg_temp.view(u uuid) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user(u);
  set local role authenticated;
  r := public.casino_daily();
  reset role;
  return r;
end $$;
-- Back-date a claim row: "this user claimed n days ago with streak s".
create or replace function pg_temp.past(u uuid, n int, s int) returns void language sql as $$
  insert into public.casino_daily_claims (user_id, day, streak, amount)
  values (u, public.casino_chicago_day() - n, s, 0) $$;

-- L = Loser, L2 = Loser 2, P = Seeded, C = commissioner, N = no team, 7..c = more losers
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select casino_test.as_user('22222222-2222-2222-2222-222222222222'); select public.casino_enter();
select casino_test.as_user('66666666-6666-6666-6666-666666666666'); select public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-000000000007'); select public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-000000000008'); select public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-000000000009'); select public.casino_enter();
select casino_test.as_user('a0000000-0000-0000-0000-00000000000a'); select public.casino_enter();
reset role;

-- ---------- 1. once per day ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; r jsonb; r2 jsonb; b0 bigint;
begin
  v := pg_temp.view(L);
  perform pg_temp.check(not (v->>'claimed')::boolean and (v->>'streak')::int = 0, 'fresh: not claimed, no streak');
  perform pg_temp.check((v->>'next_streak')::int = 1 and (v->>'next_amount')::bigint = 500, 'fresh: day 1 pays 500');
  perform pg_temp.check(v->'ladder' = '[500, 1000, 1500, 2500, 3500, 5000, 7500]'::jsonb, 'ladder from config: ' || (v->'ladder')::text);
  b0 := pg_temp.bal(L);
  r := pg_temp.claim(L);
  perform pg_temp.check((r->>'paid')::bigint = 500 and not (r->>'already')::boolean, 'day 1 paid 500: ' || r::text);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 500 and (r->>'balance')::bigint = b0 + 500, 'wallet +500');
  perform pg_temp.check((r->>'streak')::int = 1 and (r->>'claimed')::boolean, 'streak 1, claimed');
  r2 := pg_temp.claim(L);
  perform pg_temp.check((r2->>'already')::boolean and r2->>'paid' is null, 'second claim: already, nothing paid');
  perform pg_temp.check(pg_temp.bal(L) = b0 + 500, 'second claim moved no chips');
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = L and game = 'daily') = 1, 'one daily ledger row');
  v := pg_temp.view(L);
  perform pg_temp.check((v->>'claimed')::boolean and (v->>'next_amount')::bigint = 1000, 'tomorrow previews day 2 = 1,000');
end $$;
select 'daily once: passed';

-- ---------- 2. streak math ----------
do $$
declare r jsonb;
  L2 uuid := '44444444-4444-4444-4444-444444444444';
  U7 uuid := 'a0000000-0000-0000-0000-000000000007';
  U8 uuid := 'a0000000-0000-0000-0000-000000000008';
  U9 uuid := 'a0000000-0000-0000-0000-000000000009';
begin
  perform pg_temp.past(L2, 1, 3);                -- yesterday was day 3
  r := pg_temp.claim(L2);
  perform pg_temp.check((r->>'streak')::int = 4 and (r->>'paid')::bigint = 2500, 'day 4 pays 2,500: ' || r::text);
  perform pg_temp.past(U7, 1, 6);                -- day 7 pays the top rung
  r := pg_temp.claim(U7);
  perform pg_temp.check((r->>'streak')::int = 7 and (r->>'paid')::bigint = 7500, 'day 7 pays 7,500');
  perform pg_temp.past(U8, 1, 41);               -- and holds there
  r := pg_temp.claim(U8);
  perform pg_temp.check((r->>'streak')::int = 42 and (r->>'paid')::bigint = 7500, 'day 42 still 7,500');
  perform pg_temp.past(U9, 2, 5);                -- missed yesterday: back to day 1
  perform pg_temp.check((pg_temp.view(U9)->>'streak')::int = 0, 'a missed day shows no live streak');
  r := pg_temp.claim(U9);
  perform pg_temp.check((r->>'streak')::int = 1 and (r->>'paid')::bigint = 500, 'missed a day: reset to day 1');
  perform pg_temp.past(U9, 1, 2) ; -- (unique day: yesterday row is new, harmless)
  perform pg_temp.check((select streak from public.casino_daily_claims where user_id = U9 and day = public.casino_chicago_day()) = 1,
    'a back-dated row can''t rewrite today''s claim');
end $$;
select 'daily streak: passed';

-- ---------- 3. budget ----------
do $$
declare P uuid := '22222222-2222-2222-2222-222222222222'; C uuid := '66666666-6666-6666-6666-666666666666';
        r jsonb; b0 bigint; i bigint; e text;
begin
  -- player cap reached: the login bonus pauses, streak still counts
  update public.casino_giveaway_cfg set value = 0 where key = 'player_day_cap';
  b0 := pg_temp.bal(P);
  r := pg_temp.claim(P);
  perform pg_temp.check((r->>'paused')::boolean and (r->>'paid')::bigint = 0, 'capped: paused, 0 paid: ' || r::text);
  perform pg_temp.check(pg_temp.bal(P) = b0 and (r->>'streak')::int = 1, 'capped: no chips, streak 1 kept');
  perform pg_temp.check(r->>'message' like '%tapped out%', 'capped: tapped out line');
  update public.casino_giveaway_cfg set value = 25000 where key = 'player_day_cap';

  -- promo claims draw on the same budget: refused while the day is spent, offer stays open
  update public.casino_giveaway_cfg set value = (select coalesce(sum(delta), 0) from public.casino_ledger where game in ('promo', 'daily', 'bowl') and delta > 0) + 1000
   where key = 'day_cap';
  perform pg_temp.check(public.casino_giveaway_left(C) = 1000, 'left = day cap minus what was given: ' || public.casino_giveaway_left(C));
  i := public.casino_promo_issue(C, 'free_chips', '{"amount": 5000}', 'seg', 'why');
  b0 := pg_temp.bal(C);
  e := pg_temp.err(format('public.casino_promo_redeem_core(%L, %s)', C, i));
  perform pg_temp.check(e like '%tapped out%', 'promo over the budget refused: ' || coalesce(e, 'it paid'));
  perform pg_temp.check(pg_temp.bal(C) = b0 and (select status from public.casino_promo_offers where id = i) = 'offered',
    'refused promo: no chips, offer still claimable');
  -- a smaller one fits
  i := public.casino_promo_issue(C, 'free_chips', '{"amount": 1000}', 'seg', 'why');
  perform public.casino_promo_redeem_core(C, i);
  perform pg_temp.check(pg_temp.bal(C) = b0 + 1000 and public.casino_giveaway_left(C) = 0, 'a promo that fits pays and spends the day');
  -- apology top-ups are Charlie's call: exempt
  i := public.casino_promo_issue_apology(C, b0 + 51000, false, 'test apology');
  perform public.casino_promo_redeem_core(C, i);
  perform pg_temp.check(pg_temp.bal(C) = b0 + 51000, 'apology tops up past a spent budget');
  perform pg_temp.check(public.casino_giveaway_left(C) = 0, 'apology did not count against the budget');
  -- an offer Charlie marks params.budget_exempt pays past a spent budget and doesn't count
  i := public.casino_promo_issue(C, 'free_chips', '{"amount": 2000, "budget_exempt": "true"}', 'seg', 'why');
  b0 := pg_temp.bal(C);
  perform public.casino_promo_redeem_core(C, i);
  perform pg_temp.check(pg_temp.bal(C) = b0 + 2000, 'budget_exempt offer pays past a spent budget');
  perform pg_temp.check(public.casino_giveaway_left(C) = 0, 'budget_exempt offer did not count against the budget');
  -- week cap binds too
  update public.casino_giveaway_cfg set value = 50000 where key = 'day_cap';
  update public.casino_giveaway_cfg set value = 0 where key = 'week_cap';
  perform pg_temp.check(public.casino_giveaway_left(C) = 0, 'week cap binds');
  update public.casino_giveaway_cfg set value = 250000 where key = 'week_cap';
  -- yesterday's giveaways don't count against today
  update public.casino_ledger set created_at = created_at - interval '2 days' where game in ('promo', 'daily', 'bowl');
  perform pg_temp.check(public.casino_giveaway_left(C) = 25000, 'a new day: the player cap is the limit again, got ' || public.casino_giveaway_left(C));
  -- the guard itself: a raw giveaway row over the cap is refused
  update public.casino_giveaway_cfg set value = 100 where key = 'player_day_cap';
  e := pg_temp.err(format($f$public.casino_apply(%L, 'bowl', 101, '{}')$f$, C));
  perform pg_temp.check(e like '%tapped out%', 'guard refuses a bowl row over the cap');
  perform public.casino_apply(C, 'bowl', 100, '{}');
  perform public.casino_apply(C, 'slots', 5000, '{"bet": 1}');   -- game payouts are not giveaways
  update public.casino_giveaway_cfg set value = 25000 where key = 'player_day_cap';
  perform pg_temp.books();
end $$;
select 'daily budget: passed';

-- ---------- 4. concurrency ----------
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

-- (setup runs in its own statements: an open transaction here would block the dblink sessions)
create temp table t_b0 as select pg_temp.bal('a0000000-0000-0000-0000-00000000000a') as b0;
create temp table t_r1 as select pg_temp.pair('a0000000-0000-0000-0000-00000000000a', 'select public.casino_daily_claim()',
                                              'a0000000-0000-0000-0000-00000000000a', 'select public.casino_daily_claim()') as r;
do $$
declare U uuid := 'a0000000-0000-0000-0000-00000000000a'; b0 bigint := (select b0 from t_b0); r jsonb := (select r from t_r1);
begin
  -- double tap: two sessions claim for the same player at once
  perform pg_temp.check((r->0->>'ok')::boolean and (r->1->>'ok')::boolean, 'both taps answered: ' || r::text);
  perform pg_temp.check(pg_temp.bal(U) = b0 + 500, 'double tap paid once: ' || (pg_temp.bal(U) - b0));
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = U and game = 'daily') = 1, 'one ledger row');
  perform pg_temp.check(((r->0->'res'->>'already')::boolean) <> ((r->1->'res'->>'already')::boolean), 'one paid, one "already"');
end $$;

-- two players, budget room for one claim: one paid, one paused, never over
delete from public.casino_daily_claims where user_id in ('66666666-6666-6666-6666-666666666666', '11111111-1111-1111-1111-111111111111')
   and day = public.casino_chicago_day();
update public.casino_giveaway_cfg set value = (select coalesce(sum(delta), 0) from public.casino_ledger
   where game in ('promo', 'daily', 'bowl') and delta > 0
     and created_at >= (public.casino_chicago_day()::timestamp at time zone 'America/Chicago')) + 700
 where key = 'day_cap';
create temp table t_r2 as select pg_temp.pair('66666666-6666-6666-6666-666666666666', 'select public.casino_daily_claim()',
                                              '11111111-1111-1111-1111-111111111111', 'select public.casino_daily_claim()') as r;
do $$
declare r jsonb := (select r from t_r2); paid int; paused int;
begin
  paid := (select count(*) from jsonb_array_elements(r) x where (x->'res'->>'paid')::bigint = 500);
  paused := (select count(*) from jsonb_array_elements(r) x where (x->'res'->>'paused')::boolean);
  perform pg_temp.check(paid = 1 and paused = 1, 'one paid, one paused: ' || r::text);
  perform pg_temp.books();
end $$;
select 'daily concurrency: passed';

-- ---------- 5. grants ----------
do $$
begin
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_daily()', 'execute'), 'members can read the daily card');
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_daily_claim()', 'execute'), 'members can claim');
  perform pg_temp.check(not has_function_privilege('anon', 'public.casino_daily_claim()', 'execute'), 'anon can''t claim');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_daily_claim_core(uuid)', 'execute'), 'core is internal');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_giveaway_left(uuid)', 'execute'), 'budget is internal');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_giveaway_cfg', 'select'), 'caps are private');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_daily_claims', 'insert'), 'no direct claim rows');
end $$;
-- N has no team: refused
set role authenticated;
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check(pg_temp.err('public.casino_daily_claim()') like '%league members only%', 'no team, no bonus');
reset role;
select 'daily grants: passed';
