-- The $100 Million Club and Too Big to Fail (20261229004000). Run: tools/casino/run.sh club100
--   1. off = no door. On: shut at 99,999,999, open at exactly 100,000,000 (wallet and felt together); a number the first time, for good
--   2. inside: no max, a million minimum, no bonus, no chips for getting in; a hand's double may go lower than the minimum
--   3. falling under it in the middle of a hand changes nothing until it settles: then the 10M club, or the main floor
--   4. enormous bets and balances: every game takes them and pays them, or says no and moves nothing
--   5. Too Big to Fail: only after a 100M run, at zero, with the margin hand lost, passed or used; the robbery is off for them only
--   6. each of the five is 20%; it works = exactly 1,000,000, it doesn't = the refill they've earned; once a run
--   7. the crown's rules are as they were; grants; tables closed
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
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; d jsonb; e text; tid bigint; sid bigint; b0 bigint; i int; p text; n int;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[A, B]) x;
  -- 1
  perform pg_temp.have(A, 100000000);
  perform pg_temp.check(pg_temp.refused(A, $q$public.casino_room('club100')$q$) ~ '100,000,000' and (pg_temp.as(A, 'public.casino_status()')->'diamond'->'club100') = 'null', '1: off');
  update public.casino_extras_cfg set enabled = true where part in ('club100', 'bailout', 'margin');
  perform pg_temp.have(A, 99999999);
  perform pg_temp.check(pg_temp.refused(A, $q$public.casino_room('club100')$q$) ~ 'opens at 100,000,000', '1: one short');
  d := pg_temp.as(A, 'public.casino_status()')->'diamond'->'club100';
  perform pg_temp.check(not (d->>'open')::boolean and (d->>'next')::int = 1 and d->'members' = 'null', '1: past the rope: ' || d::text);
  perform pg_temp.check((pg_temp.as(B, 'public.casino_status()')->'diamond'->'club100') = 'null', '1: ten thousand hears nothing about it');
  perform pg_temp.have(A, 100000000);
  b0 := pg_temp.bal(A);
  r := pg_temp.as(A, $q$public.casino_room('club100')$q$);
  perform pg_temp.check(r->>'room' = 'club100' and pg_temp.bal(A) = b0 and (r->'diamond'->'club100'->>'no')::int = 1 and r->'diamond'->'max_bet' = 'null'
    and (r->'diamond'->>'min_bet')::bigint = 1000000 and (r->'diamond'->>'room_pct')::int = 0, '1 and 2: in at exactly 100M, Member No. 1, no gift: ' || (r->'diamond'->'club100')::text);
  perform pg_temp.as(A, $q$public.casino_room('main')$q$); perform pg_temp.as(A, $q$public.casino_room('club100')$q$);
  perform pg_temp.check((select count(*) = 1 and max(no) = 1 from public.casino_club100), '1: one number');
  -- wallet and felt together
  perform pg_temp.have(B, 60000000);
  insert into public.casino_rounds (user_id, game, bet, status, state) values (B, 'craps', 40000000, 'open', '{}');
  perform pg_temp.check((pg_temp.as(B, $q$public.casino_room('club100')$q$)->'diamond'->'club100'->>'no')::int = 2, '1: chips on the felt count, No. 2');
  delete from public.casino_rounds where user_id = B; perform public.casino_vip_sync(B);
  perform pg_temp.check(pg_temp.room(B) = 'tenm', '3: sixty million is one floor down');
  -- 2
  perform pg_temp.as(A, $q$public.casino_sit('blackjack', true)$q$);
  select s.id, s.table_id into sid, tid from public.casino_seats s where s.user_id = A and s.left_at is null and s.game = 'blackjack';
  perform pg_temp.check(sid is not null, 'a seat');
  perform pg_temp.check(pg_temp.refused(A, 'public.casino_bj_bet2(999999)') ~ 'castle', '2: a million minimum');
  -- 3: 100M, 60M down, loses: 10 + 6 stands against 10 + 10. In the club until it settles, then one floor down
  perform public.casino_bj_place2(A, 60000000, 0, 0, array[9, 10, 5, 12, 3, 3, 3, 3]);
  perform public.casino_vip_sync(A);
  perform pg_temp.check(pg_temp.room(A) = 'club100' and pg_temp.bal(A) = 40000000, '3: forty in the wallet, sixty riding: still in');
  perform pg_temp.as(A, $q$public.casino_bj_act('stand')$q$); perform public.casino_vip_sync(A);
  perform pg_temp.check(pg_temp.room(A) = 'tenm' and pg_temp.bal(A) = 40000000, '3: it settles, and it''s the 10M club: ' || pg_temp.room(A));
  -- a win pays what it pays anywhere: 3 to 2 on a natural, nothing on top
  perform pg_temp.have(A, 200000000); perform pg_temp.as(A, $q$public.casino_room('club100')$q$);
  perform public.casino_bj_place2(A, 1000001, 0, 0, array[0, 10, 12, 5, 3, 3, 3, 3]);
  perform pg_temp.check(pg_temp.bal(A) = 200000000 + 1500001, '2: a natural, 3 to 2 and no bonus: ' || pg_temp.bal(A));
  -- a double for less than the minimum is still the same hand
  perform pg_temp.have(A, 101000000);
  perform public.casino_bj_place2(A, 100500000, 0, 0, array[4, 10, 5, 12, 9, 3, 3, 3]);
  perform pg_temp.have(A, 100500000);
  perform pg_temp.as(A, $q$public.casino_bj_act('double')$q$); perform public.casino_vip_sync(A);
  perform pg_temp.check(pg_temp.bal(A) = 402000000, '4: a hundred million and doubled: ' || pg_temp.bal(A));
  -- 7: the crown goes by its own rules: nobody in the club was crowned for walking in
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id in (A, B) and game not in ('welcome', 'slots', 'blackjack')) = 0, '2: nothing given');

  -- 5
  perform pg_temp.check((select ten and hundred from public.casino_runs where user_id = A), '5: a 100M run');
  insert into public.casino_vip (user_id, club_at, status, kick_no, robbed_kick) values (A, now(), 'out', 1, 0) on conflict (user_id) do update set club_at = now(), status = 'out', kick_no = 1, robbed_kick = 0;
  perform pg_temp.have(A, 0);
  update public.casino_vip set status = 'out', kick_no = 1, robbed_kick = 0 where user_id = A;
  d := pg_temp.as(A, 'public.casino_status()')->'diamond';
  perform pg_temp.check(d->'margin' ? 'offer' and d->'bail' = 'null' and not (d->'vip'->'kick'->>'can_rob')::boolean and pg_temp.bal(A) = 0, '5: the margin call first: ' || (d->'margin')::text || (d->'bail')::text);
  perform pg_temp.check(pg_temp.refused(A, 'public.casino_rob()') ~ 'ski mask', '5: no robbery for them');
  perform pg_temp.check(pg_temp.as(A, $q$public.casino_bailout_deal('cfo')$q$) = 'null' and not exists (select 1 from public.casino_bailouts), '5: not before the margin call');
  perform public.casino_margin_start(A, array[9, 10, 5, 8, 12]); perform pg_temp.as(A, $q$public.casino_margin_act('hit', 0)$q$);
  perform pg_temp.check(pg_temp.bal(A) = 0, '5: lost it, and the club''s reload still waits');
  d := pg_temp.as(A, 'public.casino_bailout_state()');
  perform pg_temp.check((d->>'offer')::boolean and (d->>'pct')::int = 20 and (d->>'amount')::int = 1000000 and (d->>'refill')::int = 5000, '5: too big to fail: ' || d::text);
  perform pg_temp.check(pg_temp.refused(A, $q$public.casino_bailout_deal('ponzi')$q$) ~ 'pick one', '5: only the five');
  -- 6: it doesn't work: the friends' 5,000, and no second go
  r := public.casino_bailout_take(A, 'cfo', false);
  perform pg_temp.check(not (r->>'won')::boolean and r->>'pick' = 'cfo' and pg_temp.bal(A) = 5000, '6: no luck, 5,000 by the club: ' || r::text);
  perform pg_temp.check(pg_temp.as(A, $q$public.casino_bailout_deal('tv')$q$) = r and (select count(*) = 1 from public.casino_bailouts), '6: another tab gets the same answer');
  perform pg_temp.check(pg_temp.as(A, 'public.casino_status()')->'diamond'->'bail'->>'pick' = 'cfo', '6: until it''s been seen');
  perform pg_temp.as(A, 'public.casino_bailout_seen()');
  perform pg_temp.have(A, 0); perform pg_temp.check(pg_temp.bal(A) = 5000 and pg_temp.as(A, 'public.casino_bailout_state()') = 'null', '6: broke again: just the refill');
  -- up again: it works this time, after passing on the margin call
  perform pg_temp.have(A, 100000000); perform pg_temp.have(A, 0);
  perform pg_temp.as(A, 'public.casino_margin_pass()');
  perform pg_temp.check(pg_temp.bal(A) = 0 and (pg_temp.as(A, 'public.casino_bailout_state()')->>'offer')::boolean, '5: passed on the margin call: still too big to fail');
  r := public.casino_bailout_take(A, 'president', true);
  perform pg_temp.check((r->>'won')::boolean and pg_temp.bal(A) = 1000000, '6: it works: exactly a million');
  perform public.casino_bailout_take(A, 'president', true); perform pg_temp.as(A, 'public.casino_bailout_seen()');
  perform pg_temp.have(A, 0);
  perform pg_temp.check(pg_temp.bal(A) = 5000 and pg_temp.as(A, 'public.casino_bailout_state()') = 'null' and pg_temp.as(A, 'public.casino_margin_state()')->'offer' is null, '6: that bailout earns no other');
  -- margin won, then broke again without getting ahead of it: straight to the five; and passing on those is allowed
  perform pg_temp.have(A, 150000000); perform pg_temp.have(A, 0);
  perform public.casino_margin_start(A, array[0, 10, 12, 5]); perform public.casino_vip_sync(A);
  perform pg_temp.check(pg_temp.bal(A) = 10000000, 'margin: from 150M back to exactly ten'); perform pg_temp.as(A, 'public.casino_margin_seen()');
  perform pg_temp.have(A, 0);
  perform pg_temp.check((pg_temp.as(A, 'public.casino_bailout_state()')->>'offer')::boolean and pg_temp.as(A, 'public.casino_margin_state()')->'offer' is null, '5: margin spent: the five');
  perform pg_temp.as(A, $q$public.casino_bailout_deal('passed')$q$);
  perform pg_temp.check(pg_temp.bal(A) = 5000 and pg_temp.as(A, 'public.casino_bailout_state()') = 'null', '6: no thanks: the refill');
  -- typing the statement instead ends the run too; a 10M run has no bailout and keeps its robbery
  perform pg_temp.have(B, 0);
  perform pg_temp.check(pg_temp.as(B, 'public.casino_margin_state()') ? 'offer', 'B has a margin call');
  perform pg_temp.broke(B);
  perform pg_temp.check(pg_temp.as(B, 'public.casino_bailout_state()') = 'null' and not (select ten or hundred from public.casino_runs where user_id = B), '5: refilled: the run is over');
  perform pg_temp.have(B, 20000000); perform pg_temp.have(B, 0); perform pg_temp.as(B, 'public.casino_margin_pass()');
  perform pg_temp.check(pg_temp.as(B, 'public.casino_bailout_state()') = 'null', '5: twenty million isn''t too big to fail');
  update public.casino_vip set status = 'out', kick_no = 5, robbed_kick = 0 where user_id = B;
  perform pg_temp.check((pg_temp.as(B, 'public.casino_status()')->'diamond'->'vip'->'kick'->>'can_rob')::boolean, '5: B can still try the robbery');
  -- 6: twenty in a hundred, whichever they pick
  foreach p in array array['president', 'cfo', 'merger', 'yacht', 'tv'] loop
    n := 0;
    for i in 1 .. 300 loop
      update public.casino_wallets set balance = 0 where user_id = B;
      insert into public.casino_runs (user_id, ten, hundred) values (B, false, true) on conflict (user_id) do update set ten = false, hundred = true;
      n := n + (casino_bailout_take(B, p)->>'won')::boolean::int;
    end loop;
    perform pg_temp.check(n between 30 and 95, '6: ' || p || ' worked ' || n || ' of 300');
    raise notice '% worked % of 300', p, n;
  end loop;
  perform pg_temp.check((select count(*) between 19300 and 20700 from generate_series(1, 100000) where public.casino_bailout_roll()), '6: 20% over 100,000 rolls');
  -- 7
  perform pg_temp.check((select array_agg(p2.proname::text order by p2.proname) from pg_proc p2 where p2.pronamespace = 'public'::regnamespace
    and (p2.proname like 'casino\_bailout\_%' or p2.proname like 'casino\_club100\_%' or p2.proname in ('casino_is_test', 'casino_room_nomax')) and has_function_privilege('authenticated', p2.oid, 'execute'))
    = '{casino_bailout_deal,casino_bailout_seen,casino_bailout_state}', '7: grants');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_club100', 'select') and not has_table_privilege('authenticated', 'public.casino_bailouts', 'select'), '7: closed');
end $$;
