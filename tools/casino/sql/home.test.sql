-- The casino in its own database (20261225210000): the switch, the guard and the link. One database plays both parts here.
\set ON_ERROR_STOP 1
create schema if not exists vault; create schema if not exists net;
create table if not exists vault.decrypted_secrets (name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('casino_link_token', repeat('k', 64));
create table net._http_response (id bigint primary key, status_code int);
create table net.sent (id bigserial primary key, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as
$$ insert into net.sent (url, body, headers) values (url, body, headers) returning id $$;

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2');
insert into teams (team_id, team_name, user_id) values (901, 'One', '00000000-0000-0000-0000-0000000000a1'), (902, 'Two', '00000000-0000-0000-0000-0000000000a2');
insert into all_games ("GameId", cfb_season, week, "Home", "Away") values (9010, 2026, 16, 'A', 'B'), (9011, 2026, 16, 'C', 'D');
insert into picks (team_id, game_id, week, pick) values (901, 9010, 16, 'A'), (902, 9010, 16, 'B');
insert into casino_wallets (user_id, balance) values ('00000000-0000-0000-0000-0000000000a1', 1234);

create table before as select p.oid::regprocedure::text f, p.proacl::text a, r, has_function_privilege(r, p.oid, 'execute') ok
  from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r where p.pronamespace = 'public'::regnamespace;

do $$
declare m jsonb; n int; t text;
begin
  -- at home: nothing is different, nothing is sent
  assert casino_mirror_tick() = 'off' and casino_balances_tick() = 'off', 'quiet while the casino is here';
  assert casino_home_set(true) like 'no change%';
  assert has_function_privilege('authenticated', 'public.casino_status()', 'execute');

  update casino_home set link_url = 'https://other', link_key = 'pub' where id;
  t := casino_home_set(false);
  select count(*) into n from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
   where p.pronamespace = 'public'::regnamespace and p.proname like 'casino\_%' and p.prokind = 'f' and has_function_privilege(r, p.oid, 'execute')
     and p.proname not in ('casino_mirror_put', 'casino_balances_put', 'casino_bowl_now_put');
  assert n = 0, n || ' casino functions still callable after the move';
  assert (select count(*) from before b where b.f not like 'casino\_%' and not b.ok = has_function_privilege(b.r, b.f::regprocedure, 'execute')) = 0, 'football functions untouched';
  begin update casino_wallets set balance = 5 where true; assert false, 'a wallet changed after the move';
  exception when raise_exception then get stacked diagnostics t = pg_exception_hint; assert t = 'casino_moved', t; end;
  begin insert into casino_ledger (user_id, delta, balance_after, game) values ('00000000-0000-0000-0000-0000000000a1', 1, 1, 'test'); assert false, 'the ledger grew after the move';
  exception when raise_exception then null; end;
  assert casino_balance_of('00000000-0000-0000-0000-0000000000a1') = 1234, 'football keeps a copy of the balance';

  -- the first message has everything
  assert casino_mirror_tick() like 'sent%';
  select s.body into m from net.sent s order by id desc limit 1;
  assert m->>'p_token' = repeat('k', 64) and jsonb_array_length(m #> '{p,picks,rows}') = 2 and jsonb_array_length(m #> '{p,teams,all}') = (select count(*) from teams), m::text;
  assert casino_mirror_tick() = 'waiting', 'one message at a time';
  insert into net._http_response values ((select sent_id from casino_home), 200);
  assert casino_mirror_tick() = 'same', 'nothing changed, nothing sent';
end $$;

-- the other side takes it, twice, and ends up the same
create table msg as select body->'p' p from net.sent order by id desc limit 1;
create table want as select (select jsonb_agg(g order by "GameId") from all_games g) g, (select jsonb_agg(k order by team_id, game_id) from picks k) k, (select jsonb_agg(t order by team_id) from teams t) t;
update casino_home set part = 'casino' where id;
update picks set pick = 'WRONG' where team_id = 901; delete from picks where team_id = 902; insert into picks (team_id, game_id, pick) values (901, 9011, 'old');
update teams set team_name = 'old' where team_id = 902;
do $$
begin
  begin perform casino_mirror_put('guess', (select p from msg)); assert false, 'a wrong word was let in';
  exception when insufficient_privilege then null; end;
  perform casino_mirror_put(repeat('k', 64), (select p from msg)); perform casino_mirror_put(repeat('k', 64), (select p from msg));
  assert (select jsonb_agg(g order by "GameId") from all_games g) = (select g from want), 'games differ';
  assert (select jsonb_agg(t order by team_id) from teams t) = (select t from want), 'teams differ';
  assert (select jsonb_agg(k order by team_id, game_id) from picks k) = (select k from want), 'picks differ: ' || (select jsonb_agg(k)::text from picks k);
  begin perform casino_balances_put(repeat('k', 64), '{}'); assert false, 'balances belong on football';
  exception when insufficient_privilege then null; end;
end $$;

-- football again: a changed row and a gone row travel alone; a lost message sends everything again
update casino_home set part = 'football' where id;
-- right after a score only the games and the bowl line are compared; the minute tick takes the rest; nothing changed = nothing written
do $$
begin
  update all_games set "HomePts" = 3 where "GameId" = 9011; update picks set pick = pick || ' ' where team_id = 901;
  perform casino_bowl_now_put('[]');
  assert (select array_agg(k) from jsonb_object_keys((select body->'p' from net.sent order by id desc limit 1)) k) = array['all_games'], (select body::text from net.sent order by id desc limit 1);
  insert into net._http_response values ((select sent_id from casino_home), 200);
  perform set_config('casino.after_score', '', true);
  assert casino_mirror_tick() like 'sent picks %', 'the minute tick takes the picks';
  insert into net._http_response values ((select sent_id from casino_home), 200);
end $$;
create table quiet as select tbl, ctid c from casino_mirror_state;
do $$ begin assert casino_mirror_tick() = 'same'; assert not exists (select 1 from casino_mirror_state s join quiet q using (tbl) where s.ctid <> q.c), 'an unchanged fingerprint was rewritten'; end $$;
do $$
declare m jsonb;
begin
  update all_games set "HomePts" = 7 where "GameId" = 9011; delete from picks where team_id = 902;
  assert casino_mirror_tick() = 'sent picks 0, all_games 1', (select body::text from net.sent order by id desc limit 1);
  select body->'p' into m from net.sent order by id desc limit 1;
  assert m #>> '{all_games,rows,0,HomePts}' = '7' and jsonb_array_length(m #> '{picks,gone}') = 1, m::text;
  insert into net._http_response values ((select sent_id from casino_home), 500);
  perform casino_mirror_tick();
  select body->'p' into m from net.sent order by id desc limit 1;
  assert jsonb_array_length(m #> '{all_games,rows}') = (select count(*) from all_games) and m #> '{picks,all}' is not null, 'a lost message: ' || m::text;
  begin perform casino_mirror_put(repeat('k', 64), m); assert false, 'football must never take a copy';
  exception when insufficient_privilege then null; end;
  assert casino_balances_put(repeat('k', 64), '{"00000000-0000-0000-0000-0000000000a1": 777}') = 1;
  assert casino_balance_of('00000000-0000-0000-0000-0000000000a1') = 777;
  -- and home: every permission exactly as it was
  perform casino_home_set(true);
  assert (select count(*) from before b where b.ok <> has_function_privilege(b.r, b.f::regprocedure, 'execute')) = 0, 'permissions differ after the way back';
  update casino_wallets set balance = 5 where true;
  assert casino_balance_of('00000000-0000-0000-0000-0000000000a1') = 5;
end $$;

-- the pass for the casino's own database: only for somebody signed in, same player, session and end, and signed with its key
create schema if not exists extensions; create extension if not exists pgcrypto schema extensions;
do $$
declare p text; b jsonb; dec text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","session_id":"s1","exp":2000000000}', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  assert public.login_pass() is null, 'no key, no pass';
  insert into vault.decrypted_secrets values ('casino_pass_key', '00000000-0000-4000-8000-000000000000.' || repeat('ab', 32));
  p := public.login_pass();
  dec := translate(split_part(p, '.', 2), '-_', '+/');
  b := convert_from(decode(dec || repeat('=', (4 - length(dec) % 4) % 4), 'base64'), 'UTF8')::jsonb;
  assert b->>'sub' = '00000000-0000-0000-0000-0000000000a1' and b->>'session_id' = 's1' and b->>'role' = 'authenticated' and (b->>'exp')::bigint = 2000000000, b::text;
  dec := translate(split_part(p, '.', 3), '-_', '+/');
  assert decode(dec || repeat('=', (4 - length(dec) % 4) % 4), 'base64') = extensions.hmac(convert_to(split_part(p, '.', 1) || '.' || split_part(p, '.', 2), 'UTF8'), decode(repeat('ab', 32), 'hex'), 'sha256');
  perform set_config('request.jwt.claims', '{"role":"anon","exp":2000000000}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  assert public.login_pass() is null, 'nobody signed in';
  assert has_function_privilege('authenticated', 'public.login_pass()', 'execute') and not has_function_privilege('anon', 'public.login_pass()', 'execute');
end $$;
