-- The ladder (20261230130000). Run: tools/casino/run.sh ladder
--   the dealer's soft 17 and surrender follow the room the bet came from, written down at the deal; shared tables and the lower rooms don't change
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.refused(q text, like_ text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL: went through: %', q; exception when others then if sqlerrm like 'FAIL:%' or sqlerrm not ilike like_ then raise; end if; end $$;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
-- one hand: player 10+9 = 19, dealer 6 up, ace under (soft 17), then a 4 (21). card % 13: 0 ace, 1 two ... 9 ten
do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; v jsonb; shoe int[]; tid bigint; r record;
begin
  update casino_extras_cfg set enabled = true where part = 'club100';
  shoe := (select array_agg(case i when 1 then 9 when 2 then 5 when 3 then 8 when 4 then 0 when 5 then 3 else (i * 7) % 312 end order by i) from generate_series(1, 312) i);
  for r in select * from (values ('main', false, 0, 17, true), ('main', true, 0, 17, true), ('tenm', false, 1, 17, true), ('tenm', true, 2, 21, true), ('club100', true, 3, 21, false)) x(room, ladder, n, dealer, sur) loop
    update casino_seats set left_at = now() where user_id = A;
    update casino_tier_cfg set enabled = r.ladder where part = 'ladder';
    update casino_wallets set balance = 500000000, room = r.room where user_id = A;
    perform casino_test.as_user(A);
    perform casino_sit('blackjack', true);
    v := casino_bj_state();
    perform pg_temp.check((v->'rules'->>'s17')::boolean = (r.dealer = 17) and (v->'rules'->>'surrender')::boolean = r.sur, format('posted before the bet: %s %s %s', r.room, r.ladder, v->'rules'));
    v := casino_bj_place2(A, case r.room when 'main' then 50000 else 1000000 end, 0, 0, shoe);
    perform pg_temp.check(v->>'phase' = 'playing' and v->'dealer'->'cards'->>0 = '5', 'the hand I meant: ' || (v->'dealer')::text || (v->>'phase'));
    perform pg_temp.check((v->'can'->>'surrender')::boolean = r.sur, 'surrender: ' || r.room);
    if not r.sur then perform pg_temp.refused(format('select public.casino_bj_move(%L, %L)', A, 'surrender'), '%can''t surrender%'); end if;
    -- mid-hand: the switch and the room both change, the hand doesn't
    update casino_tier_cfg set enabled = not r.ladder where part = 'ladder';
    update casino_wallets set room = case r.room when 'main' then 'tenm' else 'main' end where user_id = A;
    perform pg_temp.check((casino_bj_state()->'rules'->>'s17')::boolean = (r.dealer = 17), 'this hand''s rules stay up: ' || r.room);
    perform casino_bj_move(A, 'stand');
    select casino_bj_total(casino_bj_ints(t.state->'dealer')) into tid from casino_tables t join casino_seats s on s.table_id = t.id and s.user_id = A and s.left_at is null;
    perform pg_temp.check(tid = r.dealer, format('%s, ladder %s: the dealer ends on %s, not %s', r.room, r.ladder, r.dealer, tid));
    perform pg_temp.check((select payout = case when r.dealer = 17 then 2 * bet else 0 end from casino_results where user_id = A order by id desc limit 1), 'and it pays by that: ' || r.room);
  end loop;
  -- a shared table: the main floor's rules, whoever sits there
  update casino_seats set left_at = now() where user_id = A; update casino_tier_cfg set enabled = true where part = 'ladder';
  update casino_wallets set balance = 500000000, room = 'tenm' where user_id = A;
  perform casino_test.as_user(A); perform casino_sit('blackjack', false);
  v := casino_bj_state(); perform pg_temp.check((v->'rules'->>'s17')::boolean, 'a shared table, before the bet');
  v := casino_bj_place2(A, 1000000, 0, 0, shoe); perform casino_bj_move(A, 'stand');
  perform pg_temp.check((select casino_bj_total(casino_bj_ints(t.state->'dealer')) = 17 from casino_tables t join casino_seats s on s.table_id = t.id and s.user_id = A and s.left_at is null), 'and after it');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_ladder_rules(text)', 'execute'), 'the page asks the table, not this');
end $$;
