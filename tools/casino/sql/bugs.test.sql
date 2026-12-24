-- Report a bug + the reward (20261225100000). Run: tools/casino/run.sh bugs
--   1. sending: members only, limits, the same words twice, bad pictures, only the listed context keys
--   2. paying: exactly 20,000 through the ledger, once, never by a player, never past an earlier report
--   3. duplicates and non-bugs pay nothing; protected bugs pay and are held
--   4. two connections confirming the same report at once: one reward (dblink)
--   5. crashed checks come back, then close; day limits; both off switches
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
-- send a report as a player; the 30-second gap is moved out of the way first
create or replace function pg_temp.send(u uuid, t text, c jsonb default '{}', shot text default null) returns text language plpgsql as $$
declare e text;
begin
  update public.casino_bug_reports set created_at = created_at - interval '1 minute' where user_id = u;
  perform casino_test.as_user(u); set local role authenticated;
  begin perform public.casino_bug_report(t, c, shot); exception when others then e := sqlerrm; end;
  reset role; return e;
end $$;
create or replace function pg_temp.mine(u uuid) returns jsonb language plpgsql as $$
declare r jsonb; begin perform casino_test.as_user(u); set local role authenticated; r := public.casino_bug_mine(); reset role; return r; end $$;

do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; L2 uuid := '44444444-4444-4444-4444-444444444444'; P uuid := '22222222-2222-2222-2222-222222222222';
  N uuid := '33333333-3333-3333-3333-333333333333'; X7 uuid := 'a0000000-0000-0000-0000-000000000007'; r jsonb; r2 jsonb; m jsonb; b0 bigint; i int; e text;
begin
  -- 1. sending
  perform pg_temp.check(pg_temp.send(N, 'the slots tab is blank') ~ 'league members', 'no team, no report');
  perform pg_temp.check((pg_temp.mine(N)->>'open') = 'false', 'no team, no form');
  perform pg_temp.check(pg_temp.send(L, '  short ') ~ 'little more', 'too short');
  perform pg_temp.check(pg_temp.send(L, repeat('x', 1001)) ~ '1,000', 'too long');
  perform pg_temp.check(pg_temp.send(L, 'the slots tab is blank', '{}', 'data:text/html;base64,AAAA') ~ 'picture', 'only a JPEG');
  perform pg_temp.check(pg_temp.send(L, 'the slots tab is blank', '{"game":"slots","email":"a@b.c","page":{"x":1},"errors":["a",{"b":2},"c","d","e","f","g"]}', 'data:image/jpeg;base64,/9j/AAAA') is null, 'a report goes in');
  select to_jsonb(q) into r from public.casino_bug_reports q where user_id = L;
  perform pg_temp.check(r->'context'->>'game' = 'slots' and not r->'context' ? 'email' and not r->'context' ? 'page' and jsonb_array_length(r->'context'->'errors') = 6, 'only the listed context: ' || (r->>'context'));
  perform pg_temp.check(pg_temp.bal(L) = 10000, 'a first-time player gets a wallet, nothing more');
  perform pg_temp.check(pg_temp.send(L, 'The slots tab is BLANK') ~ 'already sent', 'the same words twice');
  update public.casino_bug_reports set created_at = now() where user_id = L;
  perform casino_test.as_user(L); set local role authenticated; e := pg_temp.err($q$public.casino_bug_report('another thing entirely')$q$); reset role;
  perform pg_temp.check(e ~ 'few seconds', '30 seconds apart: ' || coalesce(e, 'went in'));
  perform pg_temp.check(pg_temp.send(L, 'second different thing') is null and pg_temp.send(L, 'third different thing') is null, 'three a day');
  perform pg_temp.check(pg_temp.send(L, 'fourth different thing') ~ 'for today', 'not a fourth');
  perform pg_temp.check(pg_temp.send(L2, 'my slots tab is blank too') is null, 'somebody else reports the same bug');
  m := pg_temp.mine(L);
  perform pg_temp.check(jsonb_array_length(m->'reports') = 3 and (m->>'left')::int = 0 and not (m->'reports'->0) ? 'evidence' and jsonb_array_length(pg_temp.mine(L2)->'reports') = 1, 'you see your own reports');

  -- 2. paying: first in line only, exactly once
  r := public.casino_bug_next();
  perform pg_temp.check((r->>'id')::bigint = (select min(id) from public.casino_bug_reports) and not r ? 'user_id', 'oldest first, no name on it');
  i := (r->>'id')::int; b0 := pg_temp.bal(L);
  r2 := public.casino_bug_confirm(i, 'Slots tab is blank', 'slots', false);
  perform pg_temp.check((r2->>'paid')::boolean and pg_temp.bal(L) = b0 + 20000, 'exactly 20,000');
  perform pg_temp.check((select count(*) = 1 and sum(delta) = 20000 from public.casino_ledger where user_id = L and game = 'bug'), 'one ledger row');
  perform pg_temp.check(not (public.casino_bug_confirm(i, 'Again', 'slots', false)->>'paid')::boolean and pg_temp.bal(L) = b0 + 20000, 'asked again: nothing more');
  perform pg_temp.check(pg_temp.err(format('public.casino_bug_confirm(%s, ''x'', ''slots'', false)', i + 3)) ~ 'is received', 'only a report being checked');
  update public.casino_bug_reports set status = 'checking' where id = i + 3;
  perform pg_temp.check(pg_temp.err(format('public.casino_bug_confirm(%s, ''x'', ''slots'', false)', i + 3)) ~ 'earlier', 'never past an earlier report');
  update public.casino_bug_reports set status = 'received' where id = i + 3;
  m := pg_temp.mine(L)->'reports'->2;
  perform pg_temp.check(m->>'status' = 'confirmed' and (m->>'paid')::int = 20000, 'the player sees it');

  -- 3. not a bug, and a duplicate
  r := public.casino_bug_next(); perform public.casino_bug_close((r->>'id')::bigint, 'bad_luck');
  r := public.casino_bug_next(); perform public.casino_bug_close((r->>'id')::bigint, 'feature_request');
  r := public.casino_bug_next(); perform public.casino_bug_close((r->>'id')::bigint, 'duplicate', (r2->>'bug')::bigint);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 20000 and pg_temp.bal(L2) = 10000, 'nothing for those');
  perform pg_temp.check(pg_temp.mine(L2)->'reports'->0->>'reason' = 'duplicate' and pg_temp.mine(L2)->'reports'->0->>'paid' is null, 'the second reporter sees duplicate');
  perform pg_temp.check(public.casino_bug_next() is null, 'line empty');
  perform pg_temp.check(pg_temp.err(format('public.casino_bug_confirm(%s, ''x'', ''slots'', false)', r->>'id')) ~ 'is closed', 'a closed report never pays');

  -- fixing
  r := public.casino_bug_todo();
  perform pg_temp.check(r->>'state' = 'fixing' and (public.casino_bug_todo()->>'fix_tries')::int = 2, 'a cut-off fix comes back');
  perform public.casino_bug_set((r->>'id')::bigint, 'fixing');
  perform pg_temp.check((public.casino_bug_todo()->>'fix_tries')::int = 2, 'waiting doesn''t use up a try');
  perform public.casino_bug_set((r->>'id')::bigint, 'fixed', 'abc1234');
  perform pg_temp.check(pg_temp.mine(L)->'reports'->2->>'status' = 'fixed' and public.casino_bug_todo() is null, 'fixed');

  -- protected: paid, held, never handed to the fixer
  perform pg_temp.check(pg_temp.send(P, 'the sportsbook pays the wrong side') is null, 'P reports');
  r := public.casino_bug_next(); perform public.casino_bug_confirm((r->>'id')::bigint, 'Wrong side paid', 'sportsbook', true);
  perform pg_temp.check(pg_temp.bal(P) = 30000 and public.casino_bug_todo() is null and (pg_temp.mine(P)->'reports'->0->>'held')::boolean, 'paid and held');

  -- 5. a check that keeps crashing closes itself; a wait doesn't count as a try
  perform pg_temp.check(pg_temp.send(X7, 'the roulette wheel stops spinning') is null, 'X7 reports');
  r := public.casino_bug_next(); perform public.casino_bug_wait((r->>'id')::bigint, now() + interval '1 hour');
  perform pg_temp.check(public.casino_bug_next() is null, 'waiting');
  update public.casino_bug_reports set not_before = now() - interval '1 second' where id = (r->>'id')::bigint;
  for i in 1..3 loop perform pg_temp.check((public.casino_bug_next()->>'tries')::int = i, 'try ' || i); end loop;
  perform pg_temp.check(public.casino_bug_next() is null and pg_temp.mine(X7)->'reports'->0->>'reason' = 'couldnt_check', 'three crashes, closed');

  -- day limits and switches
  perform pg_temp.check(pg_temp.send(X7, 'chips fall off the table') is null, 'X7 again');
  update public.casino_bug_cfg set checks_day = 1 where id; perform pg_temp.check(public.casino_bug_next() is null, 'checks per day');
  update public.casino_bug_cfg set checks_day = 50, enabled = false where id;
  perform pg_temp.check(public.casino_bug_next() is null and pg_temp.send(L2, 'something else is off') ~ 'closed' and (pg_temp.mine(L2)->>'open') = 'false', 'all off');
  update public.casino_bug_cfg set enabled = true, autofix = false where id;
  r := public.casino_bug_next(); perform public.casino_bug_confirm((r->>'id')::bigint, 'Chips fall off', 'tables', false);
  perform pg_temp.check(public.casino_bug_todo() is null, 'fixing off: paid, not fixed');
  update public.casino_bug_cfg set autofix = true, fixes_day = 0 where id; perform pg_temp.check(public.casino_bug_todo() is null, 'fixes per day');
  update public.casino_bug_cfg set fixes_day = 9 where id; perform pg_temp.check(public.casino_bug_todo() is not null, 'then it goes');

  -- four misses in a row: one report a day
  for i in 1..4 loop
    insert into public.casino_bug_reports (user_id, body, status, reason, created_at) values ('a0000000-0000-0000-0000-000000000008', 'junk ' || i, 'closed', 'bad_luck', now() - interval '2 days');
  end loop;
  perform pg_temp.check(public.casino_bug_left('a0000000-0000-0000-0000-000000000008') = 1 and public.casino_bug_left('a0000000-0000-0000-0000-000000000009') = 3, 'a run of misses slows a player down');

  perform casino_test.as_user(L2); set local role authenticated; m := public.casino_feed(); reset role;
  perform pg_temp.check(not m::text ~ '"bug"', 'a reward is not on the floor feed');

  -- the off switches the desk may use
  update public.casino_sports_cfg set enabled = true, live_enabled = true where id;
  update public.casino_cash_cfg set enabled = true where id;
  update public.casino_mkt_cfg set enabled = true where id;
  perform pg_temp.check(public.casino_bug_switch_off('sports_live') and public.casino_bug_switch_off('cash_out') and public.casino_bug_switch_off('markets')
    and public.casino_bug_switch_off('promos') and not public.casino_bug_switch_off('blackjack'), 'switches');
  perform pg_temp.check((select enabled and not live_enabled from public.casino_sports_cfg) and not (select enabled from public.casino_cash_cfg)
    and not (select enabled from public.casino_mkt_cfg) and public.casino_promo_killed(), 'only what was asked');

  -- known bugs never pay
  perform public.casino_bug_known('Known thing', 'vegas');
  perform pg_temp.check((select count(*) from public.casino_bug_rewards) = (select count(*) from public.casino_ledger where game = 'bug'), 'one ledger row per reward');
  perform pg_temp.check(not exists (select 1 from public.casino_wallets w where w.balance <> (select sum(delta) from public.casino_ledger l where l.user_id = w.user_id)), 'wallets = ledger');
end $$;

-- 4. two connections, the same report
do $$
declare id bigint; a text; b text; u uuid := 'a0000000-0000-0000-0000-00000000000a'; c text := format('host=%s port=%s user=postgres dbname=%s', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database());
begin perform pg_temp.check(pg_temp.send(u, 'the race never starts') is null, 'sent'); end $$;
select (public.casino_bug_next()->>'id')::bigint as rid \gset
select format('host=%s port=%s user=postgres dbname=%s', current_setting('unix_socket_directories'), current_setting('port'), current_database()) as dsn \gset
select dblink_connect('a', :'dsn'), dblink_connect('b', :'dsn') \g /dev/null
select dblink_send_query('a', format('select public.casino_bug_confirm(%s, ''Race never starts'', ''race'', false)::text from pg_sleep(0.2)', :rid)),
       dblink_send_query('b', format('select public.casino_bug_confirm(%s, ''Race never starts'', ''race'', false)::text from pg_sleep(0.2)', :rid)) \g /dev/null
select * from dblink_get_result('a') as t(x text) \g /dev/null
select * from dblink_get_result('b') as t(x text) \g /dev/null
do $$ begin
  perform pg_temp.check((select balance from public.casino_wallets where user_id = 'a0000000-0000-0000-0000-00000000000a') = 30000, 'two at once: one reward');
end $$;

-- grants: a player can send and read, nothing else
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'casino\_bug\_%' loop
    perform pg_temp.check(has_function_privilege('authenticated', f, 'execute') = (f ~ 'casino_bug_(mine|report)\('), 'authenticated: ' || f);
    perform pg_temp.check(not has_function_privilege('anon', f, 'execute'), 'anon: ' || f);
  end loop;
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_bug_reports', 'select') and not has_table_privilege('authenticated', 'public.casino_bugs', 'select')
    and not has_table_privilege('authenticated', 'public.casino_bug_cfg', 'update') and not has_table_privilege('anon', 'public.casino_bug_rewards', 'select'), 'tables closed');
end $$;
