-- What an attack review found in Margin Call and Too Big to Fail (20261229020000). Run: tools/casino/run.sh margin_holes
--   1. a prediction ticket marked at zero is still a ticket: no margin hand, no bailout
--   2. hold'em: ten million that came from a friend is no run; a million lost there is no margin call
--   3. an arrest ends the hand on the felt
--   4. the bailout is instead of the robbery
--   5. casino_vip_sync takes the wallet's lock before it reads the balance (two sessions: the review's race, see docs/casino.md)
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select to_jsonb(' || call || ')' into r; reset role; return coalesce(r, 'null');
exception when others then reset role; raise; end $$;
create or replace function pg_temp.refused(u uuid, call text) returns text language plpgsql as $$
begin perform pg_temp.as(u, call); return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.room(u uuid) returns text language sql as $$ select room from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.have(u uuid, n bigint) returns void language plpgsql as $$
begin if n <> pg_temp.bal(u) then perform public.casino_apply(u, 'slots', n - pg_temp.bal(u), '{"bet": 1}'); end if; perform public.casino_vip_sync(u); end $$;
create or replace function pg_temp.broke(u uuid) returns jsonb language sql as $$ select pg_temp.as(u, format('public.casino_broke(%L)', public.casino_reload_phrase())) $$;


do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; k int;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[A, B]) x;
  update public.casino_extras_cfg set enabled = true;
  perform pg_temp.have(A, 150000000); perform pg_temp.have(A, 0);
  perform pg_temp.check(public.casino_margin_offer(A) = 10000000, '1: broke, and offered');
  set local session_replication_role = replica;
  insert into public.casino_mkt_tickets (user_id, key, event_id, market_id, side, price, mid, stake, pays, worth, title, question, label, side_name, rule, ends, cond, token)
    values (A, gen_random_uuid(), 'e', 'm', 0, 3900, 0.02, 1000, 40000, 0, 't', 'q', 'l', 'Yes', 'r', now() + interval '1 day', 'c', 't');
  set local session_replication_role = origin;
  perform pg_temp.check(public.casino_riding(A) = 0 and public.casino_margin_offer(A) is null, '1: a ticket worth nothing on paper still pays');
  update public.casino_runs set ten = false where user_id = A;
  perform pg_temp.check(not public.casino_bailout_offer(A), '1: the bailout too');
  set local session_replication_role = replica; update public.casino_mkt_tickets set status = 'lost' where user_id = A; set local session_replication_role = origin;
  perform pg_temp.check(public.casino_bailout_offer(A), '1: lost: now it is');
  -- 4
  insert into public.casino_vip (user_id, status, kick_no, robbed_kick) values (A, 'out', 3, 2) on conflict (user_id) do update set status = 'out', kick_no = 3, robbed_kick = 2;
  perform public.casino_bailout_take(A, 'cfo', false);
  perform pg_temp.check(pg_temp.bal(A) = 0 and not (public.casino_vip_view(A)->'kick'->>'can_rob')::boolean, '4: no robbery after it: ' || (public.casino_vip_view(A)->'kick')::text);
  perform pg_temp.check((pg_temp.broke(A)->>'ok')::boolean, '4: the refill is there');
  -- 2
  perform public.casino_apply(B, 'holdem', 12000000, '{"bet": 1}'); perform public.casino_vip_sync(B);
  perform pg_temp.check(not coalesce((select ten from public.casino_runs where user_id = B), false), '2: a friend''s ten million is no run');
  perform public.casino_apply(B, 'slots', 11000000, '{"bet": 1}'); perform public.casino_vip_sync(B);
  perform pg_temp.check((select ten from public.casino_runs where user_id = B), '2: ten million of their own is');
  perform public.casino_apply(B, 'holdem', -pg_temp.bal(B), '{"bet": 1}');
  perform pg_temp.check(public.casino_margin_offer(B) is null, '2: handed to a friend at hold''em: no margin call');
  perform pg_temp.broke(B);
  -- 3
  perform pg_temp.have(B, 12000000); perform pg_temp.have(B, 0);
  r := public.casino_margin_start(B, array[9, 5, 11, 8, 12]);
  perform pg_temp.check(r->'hand'->>'status' = 'playing', '3: a hand on the felt');
  perform public.casino_apply(B, 'daily', 500, null);
  perform public.casino_arrest_seize('k1', B, '{}');
  perform pg_temp.check((select status from public.casino_margin where user_id = B order by id desc limit 1) = 'passed' and not (select ten from public.casino_runs where user_id = B)
    and public.casino_margin_offer(B) is null and pg_temp.bal(B) = 0 and public.casino_refill(B) = 1000, '3: the arrest ends it');
  -- 5
  perform pg_temp.check((select prosrc ~ 'from public.casino_wallets where user_id = p_uid for update' from pg_proc where oid = 'public.casino_vip_sync(uuid)'::regprocedure), '5: the wallet first');
end $$;
