-- The escape spin: red or black once a Chicago day, a hit ends "Evil Picky only" (20261223193000_casino_escape_spin.sql).
-- Run: tools/casino/run.sh escape
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
-- everything that must not move: every wallet and the ledger
create or replace function pg_temp.money() returns jsonb language sql as $$
  select jsonb_build_object('w', (select jsonb_agg(jsonb_build_array(user_id, balance) order by user_id) from public.casino_wallets),
                            'l', (select count(*) from public.casino_ledger)) $$;
create or replace function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Chicago')::date $$;
grant execute on function pg_temp.today() to anon, authenticated;
create or replace function pg_temp.reset(u uuid) returns void language sql as $$
  delete from public.casino_escape_spins where user_id = u;
  update public.casino_arrests set evil_only = true, freed_at = null where user_id = u; $$;

-- L = the arrested one (team 1), B = everybody else (team 4)
\set L '''11111111-1111-1111-1111-111111111111'''
\set B '''44444444-4444-4444-4444-444444444444'''
set role authenticated;
select casino_test.as_user(:L); select public.casino_enter();
select casino_test.as_user(:B); select public.casino_enter();
reset role;
select public.casino_arrest_seize('case-1', :L, '{}');
select public.casino_apply(:L, 'test', 120000, null);
select public.casino_vip_sync(:L); select public.casino_vip_sync(:B);
create temp table m0 as select pg_temp.money() m;

-- ---------- ships off; then only for him ----------
set role authenticated; select casino_test.as_user(:L);
select pg_temp.check(public.casino_escape_state() is null, 'off: no card');
select pg_temp.check(pg_temp.err('public.casino_escape_spin(pg_temp.today(), ''red'')') like '%no escape spin%', 'off: no spin');
reset role;
update public.casino_arrests set escape_on = true where key = 'case-1';
set role authenticated;
select pg_temp.check(public.casino_escape_state() @> jsonb_build_object('day', pg_temp.today(), 'free', false, 'result', null), 'his card, unused');
select casino_test.as_user(:B);
select pg_temp.check(public.casino_escape_state() is null, 'nobody else has a card');
select pg_temp.check(pg_temp.err('public.casino_escape_spin(pg_temp.today(), ''red'')') like '%no escape spin%', 'nobody else can spin');
select pg_temp.check(pg_temp.err($$public.casino_escape_resolve('11111111-1111-1111-1111-111111111111', '2026-12-23', 'red', 1, now())$$) like '%permission denied%'
  and pg_temp.err($$public.casino_escape_back('case-1')$$) like '%permission denied%'
  and pg_temp.err('(select count(*) from public.casino_escape_spins)') like '%permission denied%', 'the page can''t pick the pocket, undo or read the table');
reset role; set role anon;
select pg_temp.check(pg_temp.err('public.casino_escape_spin(''2026-12-23'', ''red'')') like '%permission denied%', 'signed out refused');
reset role;

-- ---------- both colors on every pocket ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; c text; pk int; r jsonb; want boolean; wins int; t0 text;
begin
  foreach c in array array['red', 'black'] loop
    wins := 0;
    for pk in 0..36 loop
      perform pg_temp.reset(L);
      want := pk <> 0 and (public.casino_roulette_red(pk) = (c = 'red'));
      t0 := case when pk = 0 then 'green' when public.casino_roulette_red(pk) then 'red' else 'black' end;
      r := public.casino_escape_resolve(L, pg_temp.today(), c, pk);
      wins := wins + want::int;
      perform pg_temp.check(r->'result' = jsonb_build_object('pick', c, 'pocket', pk, 'hit', want, 'color', t0), format('%s on %s', c, pk));
      perform pg_temp.check((select evil_only = not want and (freed_at is not null) = want and undone_at is null from public.casino_arrests where key = 'case-1')
        and public.casino_evil_only(L) = not want, format('%s on %s: free only on a hit', c, pk));
      perform pg_temp.check((r->'escape'->>'free')::boolean = want, format('%s on %s: the card', c, pk));
    end loop;
    perform pg_temp.check(wins = 18, c || ': 18 of 37');
  end loop;
  perform pg_temp.reset(L);
  perform pg_temp.check(pg_temp.err(format('public.casino_escape_resolve(%L, pg_temp.today(), ''red'', 37)', L)) like '%bad pocket%', 'no 00 on this wheel');
  foreach c in array array['green', '7', 'RED', ''] loop
    perform pg_temp.check(pg_temp.err(format('public.casino_escape_resolve(%L, pg_temp.today(), %L, 1)', L, c)) like '%red or black%', c || ' refused');
  end loop;
  perform pg_temp.check(pg_temp.err(format('public.casino_escape_resolve(%L, pg_temp.today(), null, 1)', L)) like '%red or black%', 'no call refused');
  perform pg_temp.check(not exists (select 1 from public.casino_escape_spins), 'a refused call doesn''t use the spin');
end $$;
select pg_temp.check((select m from m0) = pg_temp.money(), 'no ledger row, no balance change');

-- ---------- once a Chicago day, midnight included ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; r jsonb; r2 jsonb;
        late timestamptz := '2026-12-24 05:59:59+00'; early timestamptz := '2026-12-24 06:00:01+00';   -- 11:59:59 PM and 12:00:01 AM CT
begin
  r := public.casino_escape_resolve(L, '2026-12-23', 'red', 2, late);
  perform pg_temp.check(not (r->>'replay')::boolean and not (r->'result'->>'hit')::boolean and (r->'escape'->>'next_at')::timestamptz = '2026-12-24 06:00:00+00', 'a miss, the next one at midnight');
  r2 := public.casino_escape_resolve(L, '2026-12-23', 'black', 2, late);
  perform pg_temp.check((r2->>'replay')::boolean and r2->'result' = r->'result' and public.casino_evil_only(L), 'second spin the same day: the first answer, still in');
  perform pg_temp.check(pg_temp.err(format('public.casino_escape_resolve(%L, ''2026-12-24'', ''red'', 1, %L)', L, late)) like '%another day%', 'tomorrow''s spin not yet');
  r2 := public.casino_escape_resolve(L, '2026-12-23', 'black', 2, early);
  perform pg_temp.check((r2->>'replay')::boolean and r2->'result' = r->'result' and r2->'escape'->'result' = 'null', 'a retry after midnight: yesterday''s answer, today''s unused');
  r2 := public.casino_escape_resolve(L, '2026-12-24', 'red', 0, early);
  perform pg_temp.check(not (r2->>'replay')::boolean and r2->'result' @> '{"hit": false, "color": "green"}', 'the next day spins again');
  perform pg_temp.check(pg_temp.err(format('public.casino_escape_resolve(%L, ''2026-12-22'', ''red'', 1, %L)', L, early)) like '%another day%', 'no back dating');
  r2 := public.casino_escape_resolve(L, '2026-12-25', 'red', 1, early + interval '1 day');
  perform pg_temp.check((r2->'escape'->>'free')::boolean, 'a hit');
  perform pg_temp.check(public.casino_escape_view(L, early + interval '2 days') is null
    and pg_temp.err(format('public.casino_escape_resolve(%L, ''2026-12-26'', ''red'', 1, %L)', L, early + interval '2 days')) like '%no escape spin%', 'the daily spin ends once he hits');
  perform pg_temp.check((select count(*) = 3 from public.casino_escape_spins), 'three days, three rows');
  perform pg_temp.check((select evil_only and freed_at is null from public.casino_arrests where key = 'case-1') is false, 'free');
end $$;

-- ---------- what free means: Las Vegas again, no new gift for a room he already took; the arrest stays ----------
select pg_temp.reset(:L);
set role authenticated; select casino_test.as_user(:L);
select pg_temp.check(public.casino_vip_accept() @> '{"evil": true}', 'in Evil Picky''s');
reset role;
select pg_temp.check((select room from public.casino_wallets where user_id = :L) = 'evil', 'the evil room');
select public.casino_escape_resolve(:L, pg_temp.today(), 'black', 2);
select pg_temp.check((select room from public.casino_wallets where user_id = :L) = 'main' and (select status from public.casino_vip where user_id = :L) = 'invited', 'out of the room, invited');
select pg_temp.check(public.casino_arrested(:L) and (select seized > 0 and undone_at is null from public.casino_arrests where key = 'case-1'), 'the arrest stays');
select pg_temp.check((select m from m0) = pg_temp.money(), 'getting out moves no money');
set role authenticated;
select pg_temp.check(not (public.casino_status()->'diamond'->'vip'->>'evil_only')::boolean, 'the page knows');
select pg_temp.check(public.casino_vip_accept() @> '{"balance": 120000}', 'Las Vegas, and no gift for the same invitation');
select pg_temp.check((select v->>'status' = 'vegas' from (select public.casino_status()->'diamond'->'vip' v) x), 'in Las Vegas');
reset role;

-- ---------- undo ----------
select pg_temp.check(public.casino_escape_back('case-1') @> '{"ok": true, "already": false}', 'back in');
select pg_temp.check((select evil_only and freed_at is null from public.casino_arrests where key = 'case-1') and (select status from public.casino_vip where user_id = :L) = 'invited'
  and (select room from public.casino_wallets where user_id = :L) = 'main', 'Evil Picky only again, out of Vegas');
select pg_temp.check(public.casino_escape_back('case-1') @> '{"already": true}', 'twice changes nothing');
select pg_temp.check(pg_temp.err('public.casino_escape_back(''nope'')') like '%no such arrest%', 'unknown key');
select pg_temp.check((public.casino_escape_resolve(:L, pg_temp.today(), 'red', 1)->>'replay')::boolean and public.casino_evil_only(:L), 'today''s spin is still used');
select pg_temp.check((select m from m0) = pg_temp.money(), 'undo moves no money');
-- an undone arrest: no card, no spin
begin;
delete from public.casino_escape_spins;
select public.casino_arrest_undo('case-1');
select pg_temp.check(public.casino_escape_view(:L) is null and pg_temp.err(format('public.casino_escape_resolve(%L, pg_temp.today(), ''red'', 1)', :L)) like '%no escape spin%', 'arrest undone');
rollback;

-- ---------- the free 75,000 spin is another thing (skipped until 20261223190000 is in) ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint; b0 bigint;
begin
  if to_regprocedure('public.casino_promo_issue_roulette(uuid,bigint,text,integer)') is null then raise notice 'no 75k spin here'; return; end if;
  perform pg_temp.reset(L);
  i := public.casino_promo_issue_roulette(L, 75000, 'test');
  perform public.casino_escape_resolve(L, pg_temp.today(), 'red', 2);
  perform pg_temp.check((select status from public.casino_promo_offers where id = i) = 'offered', 'the escape spin leaves the 75,000 spin');
  perform pg_temp.reset(L);
  select balance into b0 from public.casino_wallets where user_id = L;
  perform public.casino_promo_roulette_resolve(L, i, '{"kind": "red"}', 1);
  perform pg_temp.check((select balance from public.casino_wallets where user_id = L) = b0 + 75000 and public.casino_escape_view(L)->'result' = 'null'
    and public.casino_evil_only(L), 'the 75,000 spin leaves the escape spin, and doesn''t free him');
end $$;

-- ---------- the door ----------
select pg_temp.reset(:L);
insert into public.casino_arrest_views (arrest_id, user_id) select id, user_id from public.casino_arrests on conflict do nothing;
update public.casino_door_cfg set enabled = true where id;
create or replace function pg_temp.at(fn text) returns void language plpgsql as $$
begin
  perform set_config('request.path', '/rpc/' || fn, false);
  perform set_config('request.headers', '{"user-agent": "Mozilla/5.0 (iPhone) Safari"}', false);
  perform set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "s1"}', false);
end $$;
select casino_test.as_user(:L);
select pg_temp.at('casino_escape_spin');
select pg_temp.check(pg_temp.err('public.casino_escape_spin(pg_temp.today(), ''red'')') like '%human%', 'no human pass refused');
select pg_temp.check(not exists (select 1 from public.casino_escape_spins), 'and the spin is still there');
select public.casino_human_grant(:L, 's1', 'Mozilla/5.0 (iPhone) Safari');
update public.casino_human set verified_at = now() - interval '121 minutes' where user_id = :L;
select pg_temp.check(pg_temp.err('public.casino_escape_spin(pg_temp.today(), ''red'')') like '%human%', 'a stale pass refused: it counts as a bet');
select public.casino_human_grant(:L, 's1', 'Mozilla/5.0 (iPhone) Safari');
select pg_temp.check((public.casino_escape_spin(pg_temp.today(), 'red')->>'ok')::boolean, 'with a pass it spins');
select set_config('request.path', '', false);
update public.casino_door_cfg set enabled = false where id;

-- ---------- two taps at once: one spin, the same answer ----------
select pg_temp.reset(:L);
select format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()) as conn \gset
select dblink_connect('a', :'conn'), dblink_connect('b', :'conn');
select dblink_exec('a', 'begin');
create temp table ra as select * from dblink('a', format('select public.casino_escape_resolve(%L, %L, ''red'', 1)', :L, pg_temp.today())) t(r jsonb);
select dblink_send_query('b', format('select public.casino_escape_resolve(%L, %L, ''black'', 1)', :L, pg_temp.today()));
select pg_sleep(0.4);
select pg_temp.check(dblink_is_busy('b') = 1, 'the second tap waits');
select dblink_exec('a', 'commit');
create temp table rb as select * from dblink_get_result('b') t(r jsonb);
select pg_temp.check((select ra.r->'result' = rb.r->'result' and (rb.r->>'replay')::boolean from ra, rb) and (select count(*) = 1 from public.casino_escape_spins), 'one spin, one answer');
