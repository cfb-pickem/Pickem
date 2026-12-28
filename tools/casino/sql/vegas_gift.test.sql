-- The Las Vegas gift: 50,000 once a player, ever (20261231130000_casino_vegas_gift_once.sql). Run: tools/casino/run.sh vegas_gift
-- Every statement commits on its own, so the deferred VIP sync runs between them the way it does after a real bet.
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.set_bal(u uuid, b bigint) returns void language sql as $$
  select public.casino_apply(u, 'test', b - balance, null) from public.casino_wallets where user_id = u and balance <> b $$;
create or replace function pg_temp.gifts(u uuid) returns bigint language sql as $$
  select count(*) from public.casino_ledger where user_id = u and game = 'vegas' $$;
create or replace function pg_temp.vip() returns jsonb language sql as $$ select public.casino_status()->'diamond'->'vip' $$;
\set A '''22222222-2222-2222-2222-222222222222'''
\set B '''44444444-4444-4444-4444-444444444444'''
\set C '''a0000000-0000-0000-0000-000000000007'''
\set D '''11111111-1111-1111-1111-111111111111'''
select casino_test.as_user(:A), public.casino_enter();
select casino_test.as_user(:B), public.casino_enter();
select casino_test.as_user(:C), public.casino_enter();
select casino_test.as_user(:D), public.casino_enter();

-- A new player: the invitation promises 50,000 and pays it.
select casino_test.as_user(:A);
select pg_temp.set_bal(:A, 100000);
select pg_temp.check(pg_temp.vip() @> '{"status": "invited", "paid": false, "gift": 50000}', 'the first invitation comes with the gift');
select pg_temp.check((public.casino_vip_accept()->>'balance')::bigint = 150000, 'and pays it');

-- 99,000 and back, over and over: Las Vegas every time, no more chips.
do $$ declare u uuid := '22222222-2222-2222-2222-222222222222'; r jsonb; begin
  for i in 1..5 loop
    perform pg_temp.set_bal(u, case i when 1 then 99999 else 99000 end); perform public.casino_vip_sync(u);
    perform pg_temp.check(pg_temp.vip()->>'status' = 'out', 'thrown out');
    perform pg_temp.set_bal(u, 100001); perform public.casino_vip_sync(u);
    perform pg_temp.check(pg_temp.vip() @> '{"status": "invited", "paid": true}', 'invited again, and the page promises no gift');
    r := public.casino_vip_accept();
    perform pg_temp.check((r->>'balance')::bigint = 100001, 'no second 50,000: ' || r::text);
    perform pg_temp.check(r->'diamond' @> '{"room": "vegas", "room_pct": 2}', 'in Las Vegas all the same');
  end loop;
  perform pg_temp.check(pg_temp.vip() @> '{"status": "vegas", "trips": 6, "club": true}', 'six trips');
end $$;
select pg_temp.check(pg_temp.gifts(:A) = 1, 'one gift in all');
select public.casino_room('main'), public.casino_room('vegas');   -- the door still works

-- An invitation let go (under 100,000 before accepting) doesn't cost anybody the first gift.
select casino_test.as_user(:B);
select pg_temp.set_bal(:B, 100000); select pg_temp.set_bal(:B, 90000); select pg_temp.set_bal(:B, 100000);
select pg_temp.check(pg_temp.vip() @> '{"status": "invited", "invite_no": 2, "paid": false}', 'still to come');
select pg_temp.check((public.casino_vip_accept()->>'balance')::bigint = 150000, 'the first gift, on the second invitation');

-- Two accepts at the same moment (two phones): one gift.
create or replace function casino_test.accept_held(p_uid uuid, p_hold float8) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user(p_uid);
  begin r := public.casino_vip_accept(); exception when raise_exception then return jsonb_build_object('err', sqlerrm); end;
  perform pg_sleep(p_hold); return r;
end $$;
select pg_temp.set_bal(:C, 120000);
do $$ declare a jsonb; b jsonb; u uuid := 'a0000000-0000-0000-0000-000000000007';
  conn text := format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database());
begin
  perform dblink_connect('ca', conn); perform dblink_connect('cb', conn);
  perform dblink_send_query('ca', format('select casino_test.accept_held(%L, 0.5)::text', u));
  perform dblink_send_query('cb', format('select casino_test.accept_held(%L, 0.5)::text', u));
  select x::jsonb into a from dblink_get_result('ca') as t(x text); select x::jsonb into b from dblink_get_result('cb') as t(x text);
  perform dblink_disconnect('ca'); perform dblink_disconnect('cb');
  perform pg_temp.check((a ? 'err') <> (b ? 'err') and coalesce(a->>'err', b->>'err') like '%no invitation%', 'one got in, one was too late: ' || a::text || b::text);
end $$;
select pg_temp.check(pg_temp.bal(:C) = 170000 and pg_temp.gifts(:C) = 1, 'paid once');

-- The day it went live: whoever had a gift from before counts as paid, even with an unopened invitation that promised one.
select casino_test.as_user(:D);
select pg_temp.set_bal(:D, 100000); select public.casino_vip_accept();
select pg_temp.set_bal(:D, 5000); select pg_temp.set_bal(:D, 100000);
update public.casino_vip set gift_at = null, paid_invite = invite_no - 1 where user_id = :D;   -- as the old rules left it
select pg_temp.check(pg_temp.vip() @> '{"status": "invited", "paid": false}', 'the old promise');
\ir ../../../supabase/migrations/20261231130000_casino_vegas_gift_once.sql
select pg_temp.check(pg_temp.vip() @> '{"status": "invited", "paid": true}', 'marked as paid');
select pg_temp.check((select gift_at = (select min(created_at) from public.casino_ledger where user_id = :D and game = 'vegas') from public.casino_vip where user_id = :D), 'since the first one');
select pg_temp.check((public.casino_vip_accept()->>'balance')::bigint = 100000 and pg_temp.gifts(:D) = 1, 'and gets no other');
select pg_temp.check((select count(*) from public.casino_vip where gift_at is not null) = (select count(distinct user_id) from public.casino_ledger where game = 'vegas'), 'nobody else is marked');
