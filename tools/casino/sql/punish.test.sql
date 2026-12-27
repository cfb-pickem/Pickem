-- Picky Punishment (20261229000000). Run: tools/casino/run.sh punish
--   1. off = never due; the 5th refill of a night isn't, the 6th is, however they got it (typed, Diamond's tap, club)
--   2. shown once: the second ask (a reload, another tab or phone) hears no; the 7th and the 12th refill change nothing
--   3. a night runs noon to noon Chicago; the next night it can show again, and last night's never comes late
--   4. it never touches a refill: they all pay 1,000
--   5. somebody else's screen, and only the one function, from the API
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select to_jsonb(' || call || ')' into r; reset role; return r;
exception when others then reset role; raise; end $$;
create or replace function pg_temp.broke(u uuid) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform public.casino_apply(u, 'slots', -(select balance from public.casino_wallets where user_id = u), '{"bet": 1}') where (select balance from public.casino_wallets where user_id = u) > 0;
  if (select balance from public.casino_wallets where user_id = u) = 1000 then return null; end if;   -- a club did it by itself
  r := pg_temp.as(u, format('public.casino_broke(%L)', public.casino_reload_phrase()));
  perform pg_temp.check((r->>'ok')::boolean and (r->>'balance')::bigint = 1000, 'the refill pays: ' || r::text);
  return r; end $$;
create or replace function pg_temp.due(u uuid) returns boolean language sql as $$ select (pg_temp.as(u, 'public.casino_status()')->'diamond'->>'punish')::boolean $$;

do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; i int; nt date;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[A, B]) x;
  for i in 1 .. 6 loop perform pg_temp.broke(B); end loop;
  perform pg_temp.check(not pg_temp.due(B) and pg_temp.as(B, 'public.casino_punish_show()') = 'false', '1: off');
  update public.casino_extras_cfg set enabled = true where part = 'punish';
  for i in 1 .. 5 loop r := pg_temp.broke(A); end loop;
  perform pg_temp.check(not (r->'diamond'->>'punish')::boolean and not pg_temp.due(A) and pg_temp.as(A, 'public.casino_punish_show()') = 'false', '1: five is not six');
  r := pg_temp.broke(A);
  perform pg_temp.check((r->'diamond'->>'punish')::boolean and pg_temp.due(A), '1: the sixth: the refill''s own answer says so');
  perform pg_temp.check(pg_temp.as(A, 'public.casino_punish_show()') = 'true' and pg_temp.as(A, 'public.casino_punish_show()') = 'false' and not pg_temp.due(A), '2: once');
  for i in 7 .. 12 loop r := pg_temp.broke(A); perform pg_temp.check(not (r->'diamond'->>'punish')::boolean, '2: refill ' || i); end loop;
  perform pg_temp.check((select refills = 12 from public.casino_broke_nights where user_id = A), 'counted: 12');
  perform pg_temp.check(pg_temp.due(B), '5: B, switched on with six behind them: due, whatever A did');
  -- 3
  nt := public.casino_night('2026-12-27 05:59:00+00');
  perform pg_temp.check(nt = '2026-12-26' and public.casino_night('2026-12-27 06:01:00+00') = nt and public.casino_night('2026-12-27 17:59:00+00') = nt
    and public.casino_night('2026-12-27 18:00:00+00') = nt + 1, '3: 11:59 PM, 12:01 AM and 11:59 AM are one night, noon is the next');
  update public.casino_broke_nights set night = night - 1 where user_id in (A, B);
  perform pg_temp.check(not pg_temp.due(A) and not pg_temp.due(B), '3: last night''s never comes late');
  for i in 1 .. 6 loop r := pg_temp.broke(A); end loop;
  perform pg_temp.check(pg_temp.due(A) and pg_temp.as(A, 'public.casino_punish_show()') = 'true', '3: the next night it can show again');
  -- the Players Clubs' own reload counts too
  insert into public.casino_vip (user_id, club_at) values (B, now()) on conflict (user_id) do update set club_at = now();
  perform public.casino_apply(B, 'slots', -(select balance from public.casino_wallets where user_id = B), '{"bet": 1}');
  perform public.casino_vip_sync(B);
  perform pg_temp.check((select refills = 1 from public.casino_broke_nights where user_id = B and night = public.casino_night()), '1: a club reload counts');
  perform pg_temp.check((select array_agg(p.proname::text) from pg_proc p where p.proname in ('casino_extra_on', 'casino_night', 'casino_punish_at', 'casino_broke_night_trg', 'casino_punish_due', 'casino_punish_show')
    and has_function_privilege('authenticated', p.oid, 'execute')) = '{casino_punish_show}' and not has_function_privilege('anon', 'public.casino_punish_show()', 'execute'), '5: grants');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_broke_nights', 'select'), '5: tables closed');
end $$;
