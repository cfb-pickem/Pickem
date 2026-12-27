-- The Members' Lounge (20261228000000). Run: tools/casino/run.sh lounge
--   1. hidden: no player sees or can call anything, whatever pass an order gave them; a preview can
--   2. open: a pass opens it, without one the door says members, a game can be off, a revoked pass is over
--   3. The Drop: every path pays its slot, exact return per risk, money and limits
--   4. Moonshot: exact chance of every height, the clock decides, never a hint of the crash in flight, once only
--   5. two cash outs at once, two launches at once (dblink)
--   6. what other players see, and nothing from the bonus systems
--   7. merch, with made-up orders: forged, repeated, unpaid, refunded, out of order, claimed twice, guessed
--   8. Picky's Store: nobody hears of it until it's open
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
-- a call as a signed-in player, the way the page makes it: the answer, or {"err": message}
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user(u); set local role authenticated;
  begin execute 'select to_jsonb(' || call || ')' into r; exception when others then r := jsonb_build_object('err', sqlerrm); end;
  reset role; return r;
end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.fund(u uuid, n bigint) returns void language plpgsql as $$ begin
  insert into public.casino_wallets (user_id, balance) values (u, 0) on conflict do nothing; perform public.casino_apply(u, 'test', n, null); end $$;

do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; N uuid := '33333333-3333-3333-3333-333333333333';
  C uuid := 'a0000000-0000-0000-0000-000000000007'; r jsonb; r2 jsonb; q text; o casino_rounds; b0 bigint; t timestamptz; i int; k text; ta text; tc text;
begin
  perform pg_temp.fund(A, 100000); perform pg_temp.fund(B, 100000); perform pg_temp.fund(C, 100000);
  select team_name into ta from public.teams where user_id = A; select team_name into tc from public.teams where user_id = C;
  -- 1. hidden
  perform pg_temp.check(not (select open from public.casino_lounge_cfg), 'it starts hidden');
  insert into public.casino_lounge_passes (user_id, kind) values (B, 'order');
  foreach q in array array['casino_plinko_bet(10, 1, ''low'')', 'casino_rocket_bet(10)', 'casino_lounge_claim(''x'', ''y'')'] loop
    perform pg_temp.check(pg_temp.as(A, 'public.' || q)->>'err' ~ 'no such game', 'hidden, no pass: ' || q);
    perform pg_temp.check(pg_temp.as(B, 'public.' || q)->>'err' ~ 'no such game', 'hidden, bought a pass: ' || q);
    perform pg_temp.check(pg_temp.as(N, 'public.' || q)->>'err' ~ 'league members', 'no team: ' || q);
    perform pg_temp.check(pg_temp.as(null, 'public.' || q)->>'err' ~ 'sign in|league members', 'signed out: ' || q);
  end loop;
  perform pg_temp.check(not pg_temp.as(A, 'public.casino_enter()') ? 'lounge' and not pg_temp.as(A, 'public.casino_status()') ? 'lounge' and not pg_temp.as(B, 'public.casino_status()') ? 'lounge', 'hidden: the page hears nothing');
  perform pg_temp.check(public.casino_lounge_set(ta, 'preview') ~ 'given', 'a preview');
  perform pg_temp.check((pg_temp.as(A, 'public.casino_enter()')->'lounge'->>'in')::boolean, 'a preview player sees it');
  r := pg_temp.as(A, 'public.casino_plinko_bet(100, 10, ''high'')');
  perform pg_temp.check((r->>'total')::int = 1000 and jsonb_array_length(r->'balls') = 10 and jsonb_array_length(r->'history') = 1, 'a preview player plays: ' || r::text);
  perform public.casino_plinko_resolve(A, 100, 'high', array[0]);   -- 100x, 10,000 on 100, by a preview player
  perform pg_temp.check(pg_temp.as(B, 'public.casino_feed()')::text !~ 'plinko', 'hidden: not on the floor feed');
  perform pg_temp.check(not (pg_temp.as(null, 'public.casino_leaderboard()')->'house'->'by_game') ? 'plinko', 'hidden: not in the house''s games');
  update public.casino_lounge_cfg set open = true where id;
  r := pg_temp.as(B, 'public.casino_feed()');
  perform pg_temp.check((select (x->>'net')::int from jsonb_array_elements(r) x where x->>'game' = 'plinko' and x->>'delta' = '10000') = 9900, 'open: the feed says what was won: ' || r::text);
  -- 2. open
  perform pg_temp.check(pg_temp.as(C, 'public.casino_status()')->'lounge' = '{"in": false, "store": false}', 'open: a member without a pass sees a door, and no store that isn''t there');
  perform pg_temp.check(pg_temp.as(C, 'public.casino_plinko_bet(10, 1, ''low'')')->>'err' ~ 'Members', 'and can''t play');
  perform pg_temp.check(pg_temp.as(C, 'public.casino_rocket_bet(10)')->>'err' ~ 'Members', 'neither game');
  perform pg_temp.check(pg_temp.bal(C) = 100000, 'and no chip moved');
  perform pg_temp.check((pg_temp.as(B, 'public.casino_status()')->'lounge'->>'in')::boolean, 'open: the bought pass works');
  update public.casino_lounge_cfg set rocket = false where id;
  perform pg_temp.check(pg_temp.as(B, 'public.casino_rocket_bet(10)')->>'err' ~ 'Moonshot is closed' and pg_temp.as(B, 'public.casino_plinko_bet(10, 1, ''low'')') ? 'payout', 'one game off, the other on');
  update public.casino_lounge_cfg set rocket = true where id;
  perform pg_temp.check(public.casino_lounge_set(tc, 'gift') ~ 'given' and public.casino_lounge_set(tc, 'gift') ~ 'already', 'a gift, once');
  perform pg_temp.check(pg_temp.as(C, 'public.casino_plinko_bet(10, 1, ''low'')') ? 'payout', 'a gift works');
  o := public.casino_rocket_start(C, 100, null, 0);
  perform public.casino_lounge_set(tc, 'end');
  perform pg_temp.check(pg_temp.as(C, 'public.casino_plinko_bet(10, 1, ''low'')')->>'err' ~ 'Members', 'taken back');
  perform pg_temp.check((pg_temp.as(C, format('public.casino_rocket_state(%s)', o.id))->>'flying')::boolean, 'a flight already up is finished');
  update public.casino_rounds set state = state || jsonb_build_object('lift', clock_timestamp() - interval '10 seconds') where id = o.id;
  perform pg_temp.check((pg_temp.as(C, format('public.casino_rocket_cash(%s)', o.id))->>'payout')::int between 300 and 302, 'and still paid');
  -- a player on the closed house, the evil room etc. goes through casino_require_loser and casino_take_bet like any game
  perform pg_temp.check((select bool_and(pg_get_functiondef(p.oid) ~ 'casino_require_loser\(\)') from pg_proc p where p.proname in ('casino_plinko_bet', 'casino_rocket_bet', 'casino_rocket_cash', 'casino_rocket_state')), 'every play call shows ID');
  -- a day's room limits
  perform pg_temp.check(pg_temp.as(B, 'public.casino_plinko_bet(5001, 10, ''low'')')->>'err' ~ '50,000' and pg_temp.as(B, 'public.casino_rocket_bet(50001)')->>'err' ~ '50,000', 'the room''s max is on the whole drop');
  perform pg_temp.check(pg_temp.as(B, 'public.casino_plinko_bet(0, 1, ''low'')') ? 'err' and pg_temp.as(B, 'public.casino_plinko_bet(-5, 1, ''low'')') ? 'err' and pg_temp.as(B, 'public.casino_plinko_bet(10, 11, ''low'')') ? 'err'
    and pg_temp.as(B, 'public.casino_plinko_bet(10, 0, ''low'')') ? 'err' and pg_temp.as(B, 'public.casino_plinko_bet(10, 1, ''cheat'')') ? 'err' and pg_temp.as(B, 'public.casino_plinko_bet(null, null, null)') ? 'err'
    and pg_temp.as(B, 'public.casino_plinko_bet(9000000000000000000, 10, ''low'')') ? 'err', 'bad drops');
  perform pg_temp.check(pg_temp.as(B, 'public.casino_rocket_bet(100, 100)') ? 'err' and pg_temp.as(B, 'public.casino_rocket_bet(100, 10001)') ? 'err' and pg_temp.as(B, 'public.casino_rocket_bet(-1)') ? 'err' and pg_temp.as(B, 'public.casino_rocket_bet(null)') ? 'err', 'bad launches');
  perform pg_temp.check(pg_temp.as(B, 'public.casino_plinko_bet(20000, 6, ''low'')') ? 'err', 'more than the room or the wallet');

  -- 3. The Drop: all 4,096 paths, by the settling function's own arithmetic
  foreach k in array array['low', 'medium', 'high'] loop
    perform pg_temp.check((select round(sum((public.casino_plinko_pays(k))[abs(length(replace(p::bit(12)::text, '0', '')) - 6) + 1]) / 4096.0, 2) from generate_series(0, 4095) p) between 95.98 and 96.01, k || ' gives back 96.0%');
    for i in 0..12 loop
      b0 := pg_temp.bal(B);
      r := public.casino_plinko_resolve(B, 1000, k, array[(1 << i) - 1]);
      perform pg_temp.check((r->'balls'->0->>'slot')::int = i and pg_temp.bal(B) = b0 - 1000 + (public.casino_plinko_pays(k))[abs(i - 6) + 1] * 10 and (r->>'balance')::bigint = pg_temp.bal(B), format('%s slot %s pays', k, i));
    end loop;
  end loop;
  r := public.casino_plinko_resolve(B, 1, 'high', array[63, 63, 63]);   -- 3 x 0.20 on 1 chip: nothing whole
  perform pg_temp.check((r->>'payout')::int = 0, 'fractions of a chip stay with the house');

  -- 4. Moonshot. The draw is 1 in 10,000,000: the chance of every height is 96 / x to seven places
  perform pg_temp.check((select bool_and(public.casino_rocket_crash(960000000 / x - 1) >= x and public.casino_rocket_crash(960000000 / x) < x and abs((960000000 / x) / 1e7 * x - 96) < 0.002) from generate_series(101, 10000) x), 'the chance of every height, exactly');
  perform pg_temp.check(public.casino_rocket_crash(0) = 10000 and public.casino_rocket_crash(9999999) = 100, 'from the pad to the moon');
  perform pg_temp.check((select bool_and(public.casino_rocket_height(public.casino_rocket_secs(x)) = x and public.casino_rocket_height(public.casino_rocket_secs(x) - 1e-5) = x - 1) from generate_series(101, 10000) x), 'height and time agree');
  -- in flight: nothing about where it ends
  b0 := pg_temp.bal(B);
  r := pg_temp.as(B, 'public.casino_rocket_bet(1000)');
  perform pg_temp.check((r->>'flying')::boolean and not r ? 'crash' and not r ? 'state' and (r->>'lift_ms')::int between 1100 and 1200 and pg_temp.bal(B) = b0 - 1000, 'launched, and mum about it: ' || r::text);
  perform pg_temp.check(not pg_temp.as(B, 'public.casino_rocket_state()') ? 'crash', 'a look tells nothing either');
  perform pg_temp.check((pg_temp.as(B, format('public.casino_rocket_cash(%s)', r->>'round'))->>'flying')::boolean, 'no cash out on the pad');
  perform pg_temp.check(pg_temp.as(B, 'public.casino_rocket_bet(1000)')->>'err' ~ 'still up', 'one rocket at a time');
  perform pg_temp.check(pg_temp.as(C, format('public.casino_rocket_cash(%s)', r->>'round'))->>'err' ~ 'no rocket', 'somebody else''s rocket');
  perform pg_temp.check(pg_temp.as(C, format('public.casino_rocket_state(%s)', r->>'round'))->>'round' is null, 'or a look at it');
  update public.casino_rounds set status = 'done' where user_id = B and game = 'rocket';
  -- by the clock: crash 3.00x (draw 3,199,999). An instant before it pays that instant's height, the instant itself pays nothing
  perform pg_temp.check(public.casino_rocket_crash(3199999) = 300, 'the draw for 3.00x');
  for i in 1..6 loop
    o := public.casino_rocket_start(B, 1000, case when i = 4 then 250 when i = 5 then 301 end, 3199999); t := (o.state->>'lift')::timestamptz; b0 := pg_temp.bal(B);
    o := public.casino_rocket_settle(o, t + make_interval(secs => case i when 1 then public.casino_rocket_secs(200) when 2 then public.casino_rocket_secs(301) - 0.001 when 3 then public.casino_rocket_secs(301) + 0.001 else 30 end + 0.0001), true);
    perform pg_temp.check(o.status = 'done' and pg_temp.bal(B) - b0 = (array[2000, 3000, 0, 2500, 0, 0])[i] and o.payout = pg_temp.bal(B) - b0 and o.state->>'how' = (array['cash', 'cash', 'bust', 'auto', 'bust', 'bust'])[i], format('case %s: %s', i, to_jsonb(o)));
    o := public.casino_rocket_settle(o, t + interval '40 seconds', true); o := public.casino_rocket_settle(o, t + interval '41 seconds');
    perform pg_temp.check(pg_temp.bal(B) - b0 = (array[2000, 3000, 0, 2500, 0, 0])[i], 'settled once: ' || i);
  end loop;
  -- the moon pays by itself
  o := public.casino_rocket_start(B, 1000, null, 0); b0 := pg_temp.bal(B);
  o := public.casino_rocket_settle(o, (o.state->>'lift')::timestamptz + interval '50 seconds');
  perform pg_temp.check(o.state->>'how' = 'moon' and pg_temp.bal(B) - b0 = 100000, 'the moon');
  -- a cash out that arrived in time while a look was calling it: the clock wins, once, and the history says so
  o := public.casino_rocket_start(B, 1000, null, 3199999); t := (o.state->>'lift')::timestamptz; b0 := pg_temp.bal(B);
  o := public.casino_rocket_settle(o, t + interval '20 seconds');
  perform pg_temp.check(o.state->>'how' = 'bust', 'called');
  o := public.casino_rocket_settle(o, t + make_interval(secs => public.casino_rocket_secs(280) + 0.0001), true); o := public.casino_rocket_settle(o, t + make_interval(secs => public.casino_rocket_secs(280) + 0.0001), true);
  perform pg_temp.check(pg_temp.bal(B) - b0 = 2800 and (select count(*) = 1 and min(payout) = 2800 from public.casino_results where user_id = B and summary->>'round' = o.id::text), 'in time is in time, once');
  -- a dead phone: the next visit ends the flight, an automatic cash out still pays
  o := public.casino_rocket_start(B, 1000, 150, 3199999); b0 := pg_temp.bal(B);
  update public.casino_rounds set state = state || jsonb_build_object('lift', clock_timestamp() - interval '1 hour') where id = o.id;
  r := pg_temp.as(B, 'public.casino_enter()');
  perform pg_temp.check((r->>'balance')::bigint = b0 + 1500 and public.casino_riding(B) = 0, format('swept on the way in: %s, was %s, riding %s', r->>'balance', b0, public.casino_riding(B)));
  -- waiting: the answer comes when it happens
  o := public.casino_rocket_start(B, 1000, null, 3199999);
  update public.casino_rounds set state = state || jsonb_build_object('lift', clock_timestamp() - make_interval(secs => public.casino_rocket_secs(301) - 0.4)) where id = o.id;
  t := clock_timestamp(); r := pg_temp.as(B, format('public.casino_rocket_state(%s, true)', o.id));
  perform pg_temp.check(r->>'how' = 'bust' and (r->>'crash')::int = 300 and clock_timestamp() - t between interval '0.35 seconds' and interval '1 second', 'told as it blows up: ' || r::text);

  -- 6. no bonus of any kind, no record, no Lord by another way
  update public.casino_wallets set broke_grants = 500 where user_id = B;
  b0 := pg_temp.bal(B); r := public.casino_plinko_resolve(B, 1000, 'high', array[0]);
  perform pg_temp.check(pg_temp.bal(B) - b0 = 99000, 'a Black Diamond is paid like everybody');
  perform pg_temp.check((select enabled from public.casino_fun_cfg where part = 'records') is not null, 'records exist');
  update public.casino_fun_cfg set enabled = true where part = 'records';
  r := public.casino_plinko_resolve(B, 1000, 'high', array[0]);
  perform pg_temp.check(not exists (select 1 from public.casino_records where user_id = B), 'no House Record from in here');
  perform pg_temp.check(not public.casino_promo_wager_game('plinko') and not public.casino_promo_wager_game('rocket'), 'no bonus chips cleared in here');
end $$;

-- 5. at the same instant, from two connections
update public.casino_lounge_cfg set open = true where id;
insert into public.casino_wallets (user_id, balance) values ('a0000000-0000-0000-0000-000000000008', 0) on conflict do nothing;
select public.casino_apply('a0000000-0000-0000-0000-000000000008', 'test', 10000, null) \g /dev/null
insert into public.casino_lounge_passes (user_id, kind) values ('a0000000-0000-0000-0000-000000000008', 'gift');
select format('host=%s port=%s user=postgres dbname=%s', current_setting('unix_socket_directories'), current_setting('port'), current_database()) as dsn \gset
select dblink_connect('a', :'dsn'), dblink_connect('b', :'dsn') \g /dev/null
select dblink_exec(c, 'set request.jwt.claim.sub = ''a0000000-0000-0000-0000-000000000008''') from unnest(array['a', 'b']) c \g /dev/null
select dblink_send_query(c, 'select public.casino_rocket_bet(1000)::text from pg_sleep(0.2)') from unnest(array['a', 'b']) c \g /dev/null
create temp table two as select * from dblink_get_result('a', false) as t(x text) union all select * from dblink_get_result('b', false) as t(x text);
select pg_temp.check((select count(*) from public.casino_rounds where user_id = 'a0000000-0000-0000-0000-000000000008' and game = 'rocket') = 1 and pg_temp.bal('a0000000-0000-0000-0000-000000000008') = 9000, 'two launches at once: one rocket, one bet') \g /dev/null
select * from dblink_get_result('a', false) as t(x text) \g /dev/null
select * from dblink_get_result('b', false) as t(x text) \g /dev/null
update public.casino_rounds set state = state || jsonb_build_object('crash', 10000, 'lift', clock_timestamp() - interval '9.8 seconds') where user_id = 'a0000000-0000-0000-0000-000000000008';
select max(id) as rid from public.casino_rounds \gset
select dblink_send_query(c, format('select public.casino_rocket_cash(%s)::text from pg_sleep(0.2)', :rid)) from unnest(array['a', 'b']) c \g /dev/null
select * from dblink_get_result('a') as t(x text) \g /dev/null
select * from dblink_get_result('b') as t(x text) \g /dev/null
select pg_temp.check((select count(*) from public.casino_ledger where user_id = 'a0000000-0000-0000-0000-000000000008' and game = 'rocket' and delta > 0) = 1
  and pg_temp.bal('a0000000-0000-0000-0000-000000000008') = 9000 + (select payout from public.casino_rounds where id = :rid), 'two cash outs at once: paid once') \g /dev/null

-- 7. merch. The store's API is a table of ours here; the signature check is the real one
create schema if not exists extensions; create extension if not exists pgcrypto schema extensions;
create schema if not exists vault; create table if not exists vault.decrypted_secrets (name text, decrypted_secret text);
delete from vault.decrypted_secrets where name in ('casino_merch_secret', 'casino_merch_token');
create table public.zz_store (id text primary key, o jsonb);   -- gone with the test database
create or replace function public.casino_merch_get(p_path text) returns jsonb language plpgsql as $$ begin
  if exists (select 1 from public.zz_store where id = 'down') then raise exception 'casino_merch: the store answered 503'; end if;
  if p_path like '/orders.json%' then return (select jsonb_build_object('data', coalesce(jsonb_agg(o), '[]')) from public.zz_store); end if;
  return (select o from public.zz_store where id = substr(p_path, 9, length(p_path) - 13));
end $$;
create or replace function pg_temp.order(p_id text, p_email text, p_status text, p_meta jsonb default '{}') returns void language sql as $$
  insert into public.zz_store values (p_id, jsonb_build_object('id', p_id, 'app_order_id', '77.' || right(p_id, 3), 'status', p_status, 'address_to', jsonb_build_object('email', p_email),
    'metadata', '{"order_type": "external"}'::jsonb || jsonb_build_object('shop_order_id', 'S-' || p_id) || p_meta)) on conflict (id) do update set o = excluded.o $$;
create or replace function pg_temp.body(p_id text, p_type text, p_shop int default 4242) returns text language sql as $$
  select jsonb_build_object('id', gen_random_uuid(), 'type', p_type, 'resource', jsonb_build_object('id', p_id, 'type', 'order', 'data', jsonb_build_object('shop_id', p_shop)))::text $$;
create or replace function pg_temp.sig(b text, k text default repeat('s', 40)) returns text language sql as $$ select 'sha256=' || encode(extensions.hmac(convert_to(b, 'UTF8'), convert_to(k, 'UTF8'), 'sha256'), 'hex') $$;
create or replace function pg_temp.hook(p_id text, p_type text) returns text language plpgsql as $$ declare b text := pg_temp.body(p_id, p_type); begin return public.casino_merch_hook(b, pg_temp.sig(b)); end $$;
create or replace function pg_temp.passes(u uuid) returns bigint language sql as $$ select count(*) from public.casino_lounge_passes where user_id = u and ended_at is null $$;
do $$
declare D uuid := 'a0000000-0000-0000-0000-000000000009'; E uuid := 'a0000000-0000-0000-0000-00000000000a'; N uuid := '33333333-3333-3333-3333-333333333333'; b text; r jsonb; em text; b0 bigint; i int;
begin
  perform pg_temp.fund(D, 1000); perform pg_temp.fund(E, 1000);
  delete from public.casino_lounge_passes where user_id in (D, E);
  update auth.users set email = 'Dee@Example.test' where id = D; update auth.users set email = 'eve@example.test' where id = E; update auth.users set email = 'noteam@example.test' where id = N;
  perform pg_temp.order('order0001', ' dee@example.TEST', 'in-production');
  b := pg_temp.body('order0001', 'order:created');
  perform pg_temp.check(public.casino_merch_hook(b, pg_temp.sig(b)) = 'refused', 'no store connected: nothing is believed');
  insert into vault.decrypted_secrets values ('casino_merch_secret', 'short'); 
  perform pg_temp.check(public.casino_merch_hook(b, pg_temp.sig(b, 'short')) = 'refused', 'a weak secret is no secret');
  update vault.decrypted_secrets set decrypted_secret = repeat('s', 40) where name = 'casino_merch_secret';
  perform pg_temp.check(public.casino_merch_hook(b, pg_temp.sig(b)) = 'ignored', 'no shop set: ignored');
  perform pg_temp.check((select heard_at is null from public.casino_lounge_cfg), 'nothing believed, nothing heard');
  perform public.casino_store_shop('4242');
  -- forged
  perform pg_temp.check(public.casino_merch_hook(b, pg_temp.sig(b, repeat('x', 40))) = 'refused' and public.casino_merch_hook(b, null) = 'refused' and public.casino_merch_hook(b, '') = 'refused'
    and public.casino_merch_hook(b || ' ', pg_temp.sig(b)) = 'refused' and public.casino_merch_hook(null, pg_temp.sig(b)) = 'refused' and public.casino_merch_hook(b, 'sha256=') = 'refused', 'forged, unsigned or changed on the way');
  perform pg_temp.check((select heard_at is null from public.casino_lounge_cfg), 'a forged one isn''t the shop');
  b := pg_temp.body('order0001', 'order:created', 9999);
  perform pg_temp.check(public.casino_merch_hook(b, pg_temp.sig(b)) = 'ignored', 'another shop''s order');
  b := pg_temp.body('../../../x', 'order:created');
  perform pg_temp.check(public.casino_merch_hook(b, pg_temp.sig(b)) = 'ignored' and pg_temp.hook('order9999', 'order:created') = 'ignored' and pg_temp.hook('order0001', 'product:deleted') = 'ignored', 'an id that isn''t one, an order the store doesn''t know, another kind of message');
  perform pg_temp.check(not exists (select 1 from public.casino_merch_orders) and pg_temp.passes(D) = 0, 'none of it left a trace');
  -- paid, with the buyer's login: the pass is theirs, once
  b0 := pg_temp.bal(D);
  perform pg_temp.check(pg_temp.hook('order0001', 'order:sent-to-production') = 'pass given' and pg_temp.passes(D) = 1, 'a paid order opens the door by itself');
  perform pg_temp.check(pg_temp.bal(D) = b0 and not exists (select 1 from public.casino_ledger where user_id = D and game <> 'test'), 'and gives no chips');
  for i in 1..5 loop perform pg_temp.check(pg_temp.hook('order0001', 'order:updated') = 'known', 'repeated'); end loop;
  perform pg_temp.check(pg_temp.passes(D) = 1 and (select count(*) from public.casino_merch_orders) = 1, 'six messages, one order, one pass');
  perform pg_temp.check((select email_sum !~ '@' and codes @> '{SORDER0001}' from public.casino_merch_orders), 'the address itself isn''t kept');
  -- not paid yet, or not a sale
  perform pg_temp.order('order0002', 'eve@example.test', 'on-hold'); perform pg_temp.check(pg_temp.hook('order0002', 'order:created') = 'ignored', 'on hold');
  perform pg_temp.order('order0002', 'eve@example.test', 'payment-not-received'); perform pg_temp.check(pg_temp.hook('order0002', 'order:updated') = 'ignored', 'the money didn''t come');
  perform pg_temp.order('order0003', 'eve@example.test', 'in-production', '{"order_type": "sample"}'); perform pg_temp.check(pg_temp.hook('order0003', 'order:created') = 'ignored', 'a sample');
  perform pg_temp.order('order0004', 'eve@example.test', 'in-production', '{"is_reprint": true}'); perform pg_temp.check(pg_temp.hook('order0004', 'order:created') = 'ignored' and pg_temp.passes(E) = 0, 'a reprint');
  -- the store is down: an error, so it sends it again
  insert into public.zz_store values ('down', '{}');
  begin perform pg_temp.hook('order0001', 'order:updated'); raise exception 'FAIL: swallowed'; exception when others then perform pg_temp.check(sqlerrm ~ '503', sqlerrm); end;
  delete from public.zz_store where id = 'down';
  -- another email: wait for its owner
  perform pg_temp.order('order0005', 'eves.wife@example.test', 'in-production');
  perform pg_temp.check(pg_temp.hook('order0005', 'order:created') = 'waiting to be claimed', 'nobody''s login');
  r := pg_temp.as(E, 'public.casino_lounge_claim(''s-order0005'', ''eve@example.test'')'); perform pg_temp.check(not (r->>'ok')::boolean, 'the number alone isn''t enough');
  r := pg_temp.as(E, 'public.casino_lounge_claim(''S ORDER 0005'', '' Eves.Wife@example.test '')'); perform pg_temp.check((r->>'ok')::boolean and (r->'lounge'->>'in')::boolean and pg_temp.passes(E) = 1, 'claimed: ' || r::text);
  r := pg_temp.as(D, 'public.casino_lounge_claim(''S-order0005'', ''eves.wife@example.test'')'); perform pg_temp.check(r->>'why' ~ 'already' and pg_temp.passes(D) = 1, 'one order, one player');
  r := pg_temp.as(E, 'public.casino_lounge_claim(''S-order0005'', ''eves.wife@example.test'')'); perform pg_temp.check((r->>'ok')::boolean and pg_temp.passes(E) = 1, 'asked twice by its owner: still one');
  perform pg_temp.check(pg_temp.as(N, 'public.casino_lounge_claim(''S-order0005'', ''eves.wife@example.test'')')->>'err' ~ 'league', 'league only');
  -- the claim goes through the casino's own door, like a bet
  update public.casino_door_cfg set enabled = true where id;
  perform set_config('request.path', '/rpc/casino_lounge_claim', true); perform set_config('request.headers', '{"user-agent": "python-requests/2.32"}', true);
  perform pg_temp.check(pg_temp.as(D, 'public.casino_lounge_claim(''x'', ''y'')')->>'err' ~ 'No bots', 'a robot claims nothing');
  perform set_config('request.path', '', true); perform set_config('request.headers', '', true); update public.casino_door_cfg set enabled = false where id;
  -- refunded: over, for good, however the messages come
  perform pg_temp.check(pg_temp.hook('order0005', 'order:refunded') = 'refunded' and pg_temp.passes(E) = 0, 'refunded: the pass is off');
  perform pg_temp.check(pg_temp.as(E, 'public.casino_plinko_bet(10, 1, ''low'')')->>'err' ~ 'Members', 'and the door is shut');
  perform pg_temp.check(pg_temp.hook('order0005', 'order:updated') = 'refunded' and pg_temp.hook('order0005', 'order:refunded') = 'refunded' and pg_temp.passes(E) = 0, 'a late "paid" doesn''t bring it back');
  r := pg_temp.as(E, 'public.casino_lounge_claim(''S-order0005'', ''eves.wife@example.test'')'); perform pg_temp.check(r->>'why' ~ 'refunded', 'nor does the claim');
  perform pg_temp.order('order0006', 'eve@example.test', 'in-production');
  perform pg_temp.check(pg_temp.hook('order0006', 'order:refunded') = 'refunded' and pg_temp.hook('order0006', 'order:created') = 'refunded' and pg_temp.passes(E) = 0, 'the refund arrives first');
  perform pg_temp.order('order0001', 'dee@example.test', 'canceled');
  perform pg_temp.check(pg_temp.hook('order0001', 'order:updated') = 'cancelled' and pg_temp.passes(D) = 0, 'cancelled');
  perform pg_temp.order('order0007', 'dee@example.test', 'fulfilled'); perform pg_temp.order('order0008', 'dee@example.test', 'fulfilled');
  perform pg_temp.check(pg_temp.hook('order0007', 'order:created') = 'pass given' and pg_temp.hook('order0008', 'order:created') = 'pass given' and pg_temp.hook('order0007', 'order:refunded') = 'refunded' and pg_temp.passes(D) = 1, 'two orders, one sent back: still in');
  -- a message that never came: the claim asks the store
  perform pg_temp.order('order0009', 'eves.wife@example.test', 'in-production');
  r := pg_temp.as(E, 'public.casino_lounge_claim(''77.009'', ''eves.wife@example.test'')'); perform pg_temp.check((r->>'ok')::boolean and pg_temp.passes(E) = 1, 'found by asking: ' || r::text);
  -- the store kept no email: its own long order number is enough, a short one never is
  perform pg_temp.order('0123456789abcdef01234567', null, 'in-production');
  perform pg_temp.check(pg_temp.hook('0123456789abcdef01234567', 'order:created') = 'waiting to be claimed' and (select heard_at is not null from public.casino_lounge_cfg), 'no email on it');
  r := pg_temp.as(E, 'public.casino_lounge_claim(''77.567'', ''eve@example.test'')'); perform pg_temp.check(not (r->>'ok')::boolean, 'a short number can be guessed: ' || r::text);
  r := pg_temp.as(E, 'public.casino_lounge_claim(''0123456789ABCDEF-01234567'', ''eve@example.test'')'); perform pg_temp.check((r->>'ok')::boolean, 'the long one: ' || r::text);
  -- guessing
  for i in 1..12 loop r := pg_temp.as(E, format('public.casino_lounge_claim(''%s'', ''dee@example.test'')', i)); end loop;
  perform pg_temp.check(r->>'why' ~ 'enough tries' and (select count(*) from public.casino_lounge_tries where user_id = E) = 10, 'ten tries a day');
  update public.casino_home set here = false where id;
  begin perform pg_temp.hook('order0007', 'order:updated'); raise exception 'FAIL: took an order in the wrong house'; exception when others then perform pg_temp.check(sqlerrm ~ 'moved', sqlerrm); end;
  update public.casino_home set here = true where id;
  update public.casino_lounge_cfg set open = false where id;
  perform pg_temp.check(pg_temp.as(D, 'public.casino_status()')->'lounge' is null and pg_temp.as(D, 'public.casino_plinko_bet(10, 1, ''low'')')->>'err' ~ 'no such game', 'closed again: gone for everybody');
end $$;

-- 8. Picky's Store
do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; D uuid := 'a0000000-0000-0000-0000-000000000009'; N uuid := '33333333-3333-3333-3333-333333333333'; r jsonb; i int;
  item jsonb := '{"id": "mug", "sort": 1, "name": "Made-up Mug", "blurb": "x", "price": "$1", "url": "https://shop.example.test/mug", "img": "https://img.example.test/m.png"}';
begin
  perform pg_temp.check(not (select store or open from public.casino_lounge_cfg) and pg_temp.as(A, 'public.casino_store()') is null, 'empty and off: nothing, preview or not');
  begin perform public.casino_store_put('[]', true); raise exception 'FAIL: opened an empty store'; exception when others then perform pg_temp.check(sqlerrm ~ 'nothing to sell', sqlerrm); end;
  foreach r in array array[item || '{"url": "javascript:alert(1)"}', item || '{"url": "http://shop.example.test"}', item || '{"img": "https://x/\"onerror=1"}'] loop
    begin perform public.casino_store_put(jsonb_build_array(r), true); raise exception 'FAIL: took %', r; exception when others then perform pg_temp.check(sqlerrm ~ 'check constraint', sqlerrm); end;
  end loop;
  perform public.casino_store_put(jsonb_build_array(item, item || '{"id": "hat", "sort": 0, "name": "Made-up Hat"}'), false);
  perform pg_temp.check(pg_temp.as(D, 'public.casino_store()') is null and not pg_temp.as(D, 'public.casino_status()') ? 'store' and not pg_temp.as(D, 'public.casino_enter()') ? 'store', 'stocked and shut: a player hears nothing');
  r := pg_temp.as(A, 'public.casino_store()');
  perform pg_temp.check((r->>'preview')::boolean and r->'items'->0->>'id' = 'hat' and not r->'items'->0 ? 'sort' and (pg_temp.as(A, 'public.casino_status()')->>'store')::boolean, 'a preview sees it early: ' || r::text);
  perform public.casino_store_put(jsonb_build_array(item), true);
  r := pg_temp.as(D, 'public.casino_store()');
  perform pg_temp.check(not (r->>'preview')::boolean and (r->>'lounge')::boolean and jsonb_array_length(r->'items') = 1 and (pg_temp.as(D, 'public.casino_status()')->>'store')::boolean, 'open: every member, and the lounge with it: ' || r::text);
  perform pg_temp.check(pg_temp.as(N, 'public.casino_store()') is null and pg_temp.as(null, 'public.casino_store()') is null, 'but nobody from outside the league');
  update public.casino_lounge_cfg set open = false where id;
  perform pg_temp.check(not (pg_temp.as(D, 'public.casino_store()')->>'lounge')::boolean, 'lounge shut, store open: no promise of a lounge');
  perform public.casino_store_shut();
  perform pg_temp.check(pg_temp.as(D, 'public.casino_store()') is null and exists (select 1 from public.casino_store_items), 'shut again, still stocked');
end $$;

-- grants
do $$ declare f record; begin
  for f in select p.oid::regprocedure::text as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^casino_(lounge|plinko|rocket|merch|store)(_|$)' loop
    perform pg_temp.check(has_function_privilege('authenticated', f.sig, 'execute') = (f.proname in ('casino_plinko_bet', 'casino_rocket_bet', 'casino_rocket_cash', 'casino_rocket_state', 'casino_lounge_claim', 'casino_store')), 'a player: ' || f.sig);
    perform pg_temp.check(not has_function_privilege('anon', f.sig, 'execute'), 'anybody: ' || f.sig);
    perform pg_temp.check(has_function_privilege('service_role', f.sig, 'execute') = (f.proname = 'casino_merch_hook'), 'the edge function: ' || f.sig);
  end loop;
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_' || t, 'select') and not has_table_privilege('anon', 'public.casino_' || t, 'select,insert,update,delete'), 'closed: ' || t) from unnest(array['lounge_cfg', 'lounge_passes', 'lounge_tries', 'merch_orders', 'store_items']) t;
end $$;
select 'lounge: all passed';
