-- Slots: every paying line pays exactly, balance + ledger exact, bad bets
-- refused with nothing changed, exact RTP equal to the JS figure, and the public
-- RPC gated to losers. Run with tools/casino/run.sh slots. Any exception = FAIL.
-- VECTORS are repeated verbatim in tools/casino/slots.test.mjs (which checks).
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

-- Exact RTP over all 23^3 stop combinations. JS: paid 11645 / 12167, 3407 hits.
with s0 as (select x from unnest(public.casino_slots_strip(0)) x),
     s1 as (select x from unnest(public.casino_slots_strip(1)) x),
     s2 as (select x from unnest(public.casino_slots_strip(2)) x),
     all_lines as (select public.casino_slots_pay(array[s0.x, s1.x, s2.x]) w from s0, s1, s2)
select pg_temp.check(count(*) = 12167, 'combos = 12167'),
       pg_temp.check(coalesce(sum((w->>'multiplier')::int), 0) = 11645, 'sum of multipliers = 11645'),
       pg_temp.check(count(w) = 3407, 'paying combos = 3407')
  from all_lines;

-- A wallet for L2 as postgres (casino_enter needs a JWT; this is the same insert + welcome).
insert into public.casino_wallets (user_id, balance) values ('44444444-4444-4444-4444-444444444444', 0);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'welcome', 10000, null);

-- Every vector through the internal resolver: (stops, win name, multiplier).
do $$
declare
  v record; res jsonb; bal0 bigint; bal1 bigint; n0 int; n1 int; bet bigint := 37;
  uid uuid := '44444444-4444-4444-4444-444444444444';
begin
  for v in select * from (values
    (array[11,3,13], 'Picky Jackpot', 250),
    (array[7,8,0], 'Three Trophies', 50),
    (array[10,9,8], 'Three Helmets', 25),
    (array[18,5,1], 'Three Footballs', 15),
    (array[5,1,4], 'Three Hot Dogs', 10),
    (array[11,3,20], 'Two Pickys', 10),
    (array[11,3,4], 'Two Pickys', 10),
    (array[14,14,16], 'Three Goalposts', 8),
    (array[16,2,2], 'Three Foam Fingers', 5),
    (array[5,3,12], 'Two Hot Dogs', 5),
    (array[11,1,4], 'Two Hot Dogs', 5),
    (array[7,1,20], 'Hot Dog', 2),
    (array[12,9,4], 'Hot Dog', 2),
    (array[0,9,20], 'Hot Dog', 2),
    (array[12,9,20], null, 0),
    (array[14,14,21], null, 0),
    (array[11,0,0], null, 0)
  ) t(stops, name, mult) loop
    select balance into bal0 from public.casino_wallets where user_id = uid;
    select count(*) into n0 from public.casino_ledger where user_id = uid;
    res := public.casino_slots_resolve(uid, bet, v.stops);
    select balance into bal1 from public.casino_wallets where user_id = uid;
    select count(*) into n1 from public.casino_ledger where user_id = uid;
    perform pg_temp.check(res->'stops' = to_jsonb(v.stops), format('stops echoed %s', v.stops));
    perform pg_temp.check((res->>'payout')::bigint = bet * v.mult, format('payout %s', v.stops));
    perform pg_temp.check((res->>'balance')::bigint = bal0 - bet + bet * v.mult, format('returned balance %s', v.stops));
    perform pg_temp.check(bal1 = bal0 - bet + bet * v.mult, format('wallet balance %s', v.stops));
    perform pg_temp.check(n1 = n0 + case when v.mult > 0 then 2 else 1 end, format('ledger rows %s', v.stops));
    if v.name is null then
      perform pg_temp.check(res->'win' = 'null'::jsonb, format('no win %s', v.stops));
    else
      perform pg_temp.check(res->'win' = jsonb_build_object('name', v.name, 'multiplier', v.mult), format('win %s', v.stops));
    end if;
    -- grid middle row is the line; ledger notes carry the stops
    perform pg_temp.check(jsonb_build_array(res->'grid'->0->1, res->'grid'->1->1, res->'grid'->2->1) = res->'line',
                          format('grid mid = line %s', v.stops));
    perform pg_temp.check((select bool_and(note->'stops' = to_jsonb(v.stops) and game = 'slots')
                             from (select * from public.casino_ledger where user_id = uid order by id desc limit n1 - n0) l),
                          format('ledger notes %s', v.stops));
  end loop;
end $$;

-- Exact line + grid for one spin, including wrap at both ends of a strip.
select pg_temp.check(r->'line' = '["picky","picky","picky"]'::jsonb, 'jackpot line'),
       pg_temp.check(r->'grid' = '[["helmet","picky","goalpost"],["finger","picky","finger"],["hotdog","picky","goalpost"]]'::jsonb, 'jackpot grid')
  from (select public.casino_slots_resolve('44444444-4444-4444-4444-444444444444', 1, array[11,3,13]) r) x;
select pg_temp.check(r->'grid' = '[["finger","hotdog","helmet"],["trophy","finger","goalpost"],["finger","trophy","football"]]'::jsonb, 'wrap grid')
  from (select public.casino_slots_resolve('44444444-4444-4444-4444-444444444444', 1, array[0,22,0]) r) x;

-- Exact credit/debit ledger for one jackpot.
do $$
declare uid uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint; l record;
begin
  select balance into b0 from public.casino_wallets where user_id = uid;
  perform public.casino_slots_resolve(uid, 3, array[11,3,13]);
  select * into l from public.casino_ledger where user_id = uid order by id desc limit 1;
  perform pg_temp.check(l.delta = 750 and l.balance_after = b0 - 3 + 750 and l.note->>'win' = 'Picky Jackpot', 'credit row');
  select * into l from public.casino_ledger where user_id = uid order by id desc offset 1 limit 1;
  perform pg_temp.check(l.delta = -3 and l.balance_after = b0 - 3 and (l.note->>'bet')::int = 3, 'debit row');
end $$;

-- Refusals: bigger than the balance, zero, negative, too big, bad stops. Nothing changes.
do $$
declare uid uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint; n0 int; b bigint; s int[];
begin
  select balance into b0 from public.casino_wallets where user_id = uid;
  select count(*) into n0 from public.casino_ledger;
  begin perform public.casino_slots_resolve(uid, b0 + 1, array[11,3,13]); raise exception 'FAIL: overbet';
  exception when raise_exception then if sqlerrm not like 'casino: not enough%' then raise; end if; end;
  foreach b in array array[0, -5, 1000001]::bigint[] loop
    begin perform public.casino_slots_resolve(uid, b, array[11,3,13]); raise exception 'FAIL: bet % accepted', b;
    exception when raise_exception then if sqlerrm not like 'casino: bets are%' then raise; end if; end;
  end loop;
  begin perform public.casino_slots_resolve(uid, null, array[11,3,13]); raise exception 'FAIL: null bet';
  exception when raise_exception then if sqlerrm not like 'casino: bets are%' then raise; end if; end;
  for s in select x from (values (array[23,0,0]), (array[0,-1,0]), (array[0,0]), (array[0,0,0,0]), (array[0,null,0])) t(x) loop
    begin perform public.casino_slots_resolve(uid, 10, s); raise exception 'FAIL: stops % accepted', s;
    exception when raise_exception then if sqlerrm not like 'casino: bad stops%' then raise; end if; end;
  end loop;
  perform pg_temp.check((select balance from public.casino_wallets where user_id = uid) = b0, 'refusals left balance alone');
  perform pg_temp.check((select count(*) from public.casino_ledger) = n0, 'refusals wrote no ledger');
end $$;

-- Public RPC as the loser 1111... after casino_enter: balance = 10000 - bet + payout.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_enter()->>'balance')::bigint = 10000, 'L enters with 10000');
select pg_temp.check((r->>'balance')::bigint = 10000 - 100 + (r->>'payout')::bigint, 'L spin = 10000 - bet + payout')
  from (select public.casino_slots_spin(100) r) x;
do $$
declare r jsonb; bal bigint; i int; b0 bigint;
begin
  bal := (select balance from public.casino_wallets);
  for i in 1..40 loop
    r := public.casino_slots_spin(25);
    perform pg_temp.check((r->>'balance')::bigint = bal - 25 + (r->>'payout')::bigint, 'spin balance math');
    perform pg_temp.check((r->>'payout')::bigint = 25 * coalesce((r->'win'->>'multiplier')::int, 0), 'spin payout = bet x mult');
    perform pg_temp.check(jsonb_array_length(r->'stops') = 3 and jsonb_array_length(r->'grid') = 3, 'spin shape');
    perform pg_temp.check((select bool_and(s::int between 0 and 22) from jsonb_array_elements_text(r->'stops') s), 'stops in range');
    bal := (r->>'balance')::bigint;
  end loop;
  perform pg_temp.check((select balance from public.casino_wallets) = bal, 'wallet matches after 40 spins');
  -- the client can't reach the internals
  begin perform public.casino_slots_resolve(auth.uid(), 100, array[11,3,13]); raise exception 'FAIL: client called resolve';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_slots_pay(array['picky','picky','picky']); raise exception 'FAIL: client called pay';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_slots_strip(0); raise exception 'FAIL: client called strip';
  exception when insufficient_privilege then null; end;
  -- bad bets through the RPC: refused, nothing moves
  b0 := (select balance from public.casino_wallets);
  begin perform public.casino_slots_spin(b0 + 1); raise exception 'FAIL: rpc overbet';
  exception when raise_exception then if sqlerrm not like 'casino: not enough%' then raise; end if; end;
  begin perform public.casino_slots_spin(0); raise exception 'FAIL: rpc zero bet';
  exception when raise_exception then if sqlerrm not like 'casino: bets are%' then raise; end if; end;
  begin perform public.casino_slots_spin(-50); raise exception 'FAIL: rpc negative bet';
  exception when raise_exception then if sqlerrm not like 'casino: bets are%' then raise; end if; end;
  perform pg_temp.check((select balance from public.casino_wallets) = b0, 'rpc refusals left balance alone');
end $$;
reset role;

-- The commissioner gets in (core rule) even though his team is seeded.
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select public.casino_enter();
select pg_temp.check((r->>'balance')::bigint = 10000 - 10 + (r->>'payout')::bigint, 'commissioner spins')
  from (select public.casino_slots_spin(10) r) x;
reset role;

-- Playoff (not eliminated) league member plays; no-team refused; anon can't call.
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check((public.casino_enter()->>'allowed')::boolean, 'playoff member enters');
select pg_temp.check((public.casino_slots_spin(100)->>'balance') is not null, 'playoff member spins');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
do $$ begin perform public.casino_slots_spin(100); raise exception 'FAIL: no-team spun';
exception when raise_exception then if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
reset role;
set role anon;
select casino_test.as_user(null);
do $$ begin perform public.casino_slots_spin(100); raise exception 'FAIL: anon spun';
exception when insufficient_privilege then null; end $$;
reset role;
select pg_temp.check(not exists (select 1 from public.casino_wallets where user_id = '33333333-3333-3333-3333-333333333333'), 'N no wallet');
select 'slots: all passed';
