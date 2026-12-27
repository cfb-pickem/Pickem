-- The $100 Million Club: numbers nobody has seen in here yet. Run: tools/casino/run.sh club100_big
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
-- 4: every game with a hundred million, a hundred billion and a trillion a round, and a balance nobody could spend. A round either
-- plays and the books add up, or it's refused and nothing moved.
do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; bet bigint; q text; e text; b0 bigint; l0 bigint; ok int := 0; no int := 0; k int; g text; res text := '';
begin
  perform pg_temp.as(A, 'public.casino_enter()'); update public.casino_extras_cfg set enabled = true where part = 'club100';
  perform public.casino_apply(A, 'slots', 4000000000000000, '{"bet": 1}'); perform public.casino_vip_sync(A);
  perform pg_temp.as(A, $q$public.casino_room('club100')$q$);
  foreach bet in array array[100000000, 100000000000, 1000000000000]::bigint[] loop
    foreach q in array array[format('public.casino_slot_spin(%L, %s)', 'tailgate', bet), format('public.casino_slots_spin(%s)', bet),
        format('public.casino_roulette_spin(%L, %L)', 'american', format('[{"kind": "straight", "nums": [17], "amount": %s}, {"kind": "red", "amount": %s}]', bet, bet)),
        format('public.casino_craps_roll(%L)', format('[{"kind": "pass", "amount": %s}]', bet)),
        format('public.casino_vpx_deal(%L, 5, %s)', 'job', bet / 5), 'public.casino_vpx_draw(array[]::int[])'] loop
      for k in 1 .. 6 loop
        exit when q ~ 'vpx' and k > 1;
        b0 := pg_temp.bal(A); select coalesce(sum(delta), 0) into l0 from public.casino_ledger where user_id = A;
        begin perform pg_temp.as(A, q); ok := ok + 1; g := null; exception when others then g := sqlerrm; no := no + 1; end;
        if g is not null then
          res := res || E'\n' || left(q, 60) || ' -> ' || g;
          perform pg_temp.check(pg_temp.bal(A) = b0, '4: refused and nothing moved: ' || q);
        end if;
        perform pg_temp.check((select sum(delta) from public.casino_ledger where user_id = A) = pg_temp.bal(A), '4: the ledger is the balance: ' || q);
      end loop;
    end loop;
  end loop;
  raise notice 'played % refused %: %', ok, no, res;
  perform pg_temp.check(ok > 60, '4: they play');
end $$;
