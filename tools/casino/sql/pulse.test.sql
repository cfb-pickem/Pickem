-- casino_pulse(): the background reads in one call give what each gives alone, under the caller's own login.
-- And the Leaderboard's biggest win still matches casino_feed_net() row by row. Run with tools/casino/run.sh pulse.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
do $$
declare p jsonb := public.casino_pulse('{"casino_status":{},"casino_history":{"p_game":"slots"},"casino_feed":{},"casino_bowls":{},"casino_offers":{},"casino_table_diamonds":{},"casino_jackpots_view":{},"casino_here":{"p_game":"slots"}}');
begin
  perform pg_temp.check((select count(*) from jsonb_object_keys(p)) = 8, 'all eight answered ' || p::text);
  perform pg_temp.check(not jsonb_path_exists(p, '$.*.error'), 'none failed ' || p::text);
  perform pg_temp.check(p #> '{casino_status,data}' = public.casino_status(), 'status is mine');
  perform pg_temp.check(p #> '{casino_feed,data}' = public.casino_feed(), 'same feed');
  perform pg_temp.check(p #> '{casino_history,data}' = public.casino_history('slots'), 'same history');
  perform pg_temp.check(p #> '{casino_bowls,data}' = public.casino_bowls(), 'same bowls');
  perform pg_temp.check((p #> '{casino_jackpots_view,data,tiers}') = public.casino_jackpots_view()->'tiers', 'same meters');
  perform pg_temp.check(public.casino_pulse('{"casino_enter":{},"casino_status":{}}') ? 'casino_status'
    and not public.casino_pulse('{"casino_enter":{},"casino_slot_spin":{}}') ? 'casino_enter', 'only the background reads');
  perform pg_temp.check(public.casino_pulse('{}') = '{}' and public.casino_pulse(null) = '{}', 'nothing asked');
end $$;
reset role;
select pg_temp.check((select game from public.casino_presence where user_id = '44444444-4444-4444-4444-444444444444') = 'slots', 'the check-in was written');

-- somebody with no wallet: each read says so by itself, status still answers
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
do $$
declare p jsonb := public.casino_pulse('{"casino_status":{},"casino_feed":{}}');
begin
  perform pg_temp.check(p #>> '{casino_feed,error,message}' = 'casino: no wallet yet' and p #>> '{casino_feed,error,code}' = 'P0001', 'the error comes through ' || p::text);
  perform pg_temp.check(p #> '{casino_status,data}' is not null, 'one failing read leaves the others alone');
end $$;
reset role;
select pg_temp.check(not has_function_privilege('anon', 'public.casino_pulse(jsonb)', 'execute'), 'signed in only');

-- hands and races with several rows each, a refund, a row that names no hand, and a hand on another table with the same number
insert into public.casino_ledger (user_id, game, delta, balance_after, note)
select u, g, d, 10000, n from (values
  ('11111111-1111-1111-1111-111111111111'::uuid, 'blackjack', -500, '{"table":"7","hand":"1"}'::jsonb),
  ('11111111-1111-1111-1111-111111111111', 'blackjack', -500, '{"table":"7","hand":"1"}'),
  ('11111111-1111-1111-1111-111111111111', 'blackjack', -900, '{"table":"8","hand":"1"}'),
  ('11111111-1111-1111-1111-111111111111', 'blackjack', 1000, '{"table":"7","hand":"1"}'),
  ('11111111-1111-1111-1111-111111111111', 'blackjack', 2000, '{"table":"7","hand":"1"}'),
  ('11111111-1111-1111-1111-111111111111', 'blackjack', 9000, '{"table":"7","hand":"1","refund":"true"}'),
  ('44444444-4444-4444-4444-444444444444', 'race', -300, '{"table_id":"3","race_no":"2"}'),
  ('44444444-4444-4444-4444-444444444444', 'race', -200, '{"table_id":"3","race_no":"2"}'),
  ('44444444-4444-4444-4444-444444444444', 'race', 4100, '{"table_id":"3","race_no":"2"}'),
  ('44444444-4444-4444-4444-444444444444', 'blackjack', -5000, '{"table":"9"}'),
  ('44444444-4444-4444-4444-444444444444', 'blackjack', 3000, '{"table":"9"}'),
  ('44444444-4444-4444-4444-444444444444', 'slots', 700, '{"bet":100}')) x(u, g, d, n);
do $$
declare b jsonb := public.casino_leaderboard(); r record;
begin
  for r in select t.team_id, max(public.casino_feed_net(c)) as best from public.casino_ledger c join public.teams t on t.user_id = c.user_id
            where c.delta > 0 and c.game in ('slots', 'poker', 'blackjack', 'race') and not coalesce(c.note->>'refund' = 'true', false) group by 1 loop
    perform pg_temp.check((select (p->>'biggest_win')::bigint from jsonb_array_elements(b->'players') p where (p->>'team_id')::bigint = r.team_id) = greatest(r.best, 0),
      'biggest win of team ' || r.team_id || ' is ' || r.best);
  end loop;
  perform pg_temp.check((select (p->>'biggest_win')::bigint from jsonb_array_elements(b->'players') p where (p->>'team_id')::bigint = 1) = 2000, 'two payouts of one hand');
  perform pg_temp.check((select (p->>'biggest_win')::bigint from jsonb_array_elements(b->'players') p where (p->>'team_id')::bigint = 4) = 3600, 'the race');
end $$;
