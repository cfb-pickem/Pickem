-- The underground casino: one free roulette spin (20261223190000_casino_underground_spin.sql).
-- Run: tools/casino/run.sh underground
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.fresh(u uuid) returns bigint language plpgsql as $$   -- a new offer (the last one is spent)
begin
  update public.casino_promo_offers set status = 'void' where user_id = u and status = 'offered';
  return public.casino_promo_issue_roulette(u, 75000, 'test');
end $$;

-- L = Loser (team 1), A = Loser 2 (team 4)
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
reset role;

-- ---------- every kind of bet on every pocket: exact money, and the same call the real table makes ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; T uuid := '44444444-4444-4444-4444-444444444444';
        b jsonb; pk int; i bigint; r jsonb; t0 jsonb; want bigint; wins int; n0 bigint;
begin
  for b in select x from jsonb_array_elements('[{"kind":"red"},{"kind":"black"},{"kind":"odd"},{"kind":"even"},{"kind":"low"},{"kind":"high"},
      {"kind":"dozen","n":1},{"kind":"dozen","n":2},{"kind":"dozen","n":3},{"kind":"column","n":1},{"kind":"column","n":2},{"kind":"column","n":3},
      {"kind":"straight","nums":[0]},{"kind":"straight","nums":[17]},{"kind":"straight","nums":[36]},{"kind":"split","nums":[0,3]},{"kind":"split","nums":[17,20]},
      {"kind":"street","nums":[16,17,18]},{"kind":"trio","nums":[0,2,3]},{"kind":"corner","nums":[1,2,4,5]},{"kind":"first_four"},{"kind":"sixline","nums":[31,32,33,34,35,36]}]'::jsonb) x loop
    wins := 0;
    for pk in 0..36 loop
      t0 := public.casino_roulette_resolve(T, 'european', jsonb_build_array(b || '{"amount": 1}'), pk);   -- the table, 1 chip
      update public.casino_wallets set balance = 3210 where user_id = L;
      i := pg_temp.fresh(L);
      select coalesce(max(id), 0) into n0 from public.casino_ledger where user_id = L;
      r := public.casino_promo_roulette_resolve(L, i, b, pk);
      want := 75000 * greatest(0, (t0->>'payout')::bigint - 1);
      wins := wins + (want > 0)::int;
      perform pg_temp.check(pg_temp.bal(L) = 3210 + want and (r->>'balance')::bigint = 3210 + want, format('%s on %s: exact money', b, pk));
      perform pg_temp.check(r->'offer'->>'status' = 'used' and (r->'offer'->>'paid')::bigint = want
        and (r->'offer'->'result'->>'won')::bigint = want and (r->'offer'->'result'->>'pocket')::int = pk
        and r->'offer'->'result'->>'color' = t0->>'color' and r->'offer'->'result' @> b, format('%s on %s: result', b, pk));
      perform pg_temp.check((select count(*) = (want > 0)::int and coalesce(sum(delta), 0) = want from public.casino_ledger
        where user_id = L and id > n0), format('%s on %s: one ledger row on a win, none on a loss', b, pk));
    end loop;
    perform pg_temp.check(wins = cardinality(public.casino_roulette_cover('european', b)), b::text || ': wins on the right share of the wheel');
  end loop;
  -- a straight number, hit: 35 to 1 on 75,000, on every number
  for pk in 0..36 loop
    update public.casino_wallets set balance = 0 where user_id = L;
    r := public.casino_promo_roulette_resolve(L, pg_temp.fresh(L), jsonb_build_object('kind', 'straight', 'nums', jsonb_build_array(pk)), pk);
    perform pg_temp.check(pg_temp.bal(L) = 2625000 and (r->'offer'->>'paid')::bigint = 2625000, format('number %s hit pays 2,625,000', pk));
  end loop;
  update public.casino_wallets set balance = 3210 where user_id = L;
end $$;

-- ---------- once ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; A uuid := '44444444-4444-4444-4444-444444444444'; i bigint; b0 bigint; r jsonb; r2 jsonb; k text;
begin
  i := pg_temp.fresh(L); b0 := pg_temp.bal(L);
  r := public.casino_promo_roulette_resolve(L, i, '{"kind": "red"}', 1);
  r2 := public.casino_promo_roulette_resolve(L, i, '{"kind": "dozen", "n": 3}', 36);
  perform pg_temp.check((r2->>'replay')::boolean and not (r->>'replay')::boolean and r2->'offer' = r->'offer' and pg_temp.bal(L) = b0 + 75000,
    'second use: same result, no money');
  perform casino_test.as_user(L);
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%already used%', 'claim after the spin refused');

  i := pg_temp.fresh(L); b0 := pg_temp.bal(L);
  perform casino_test.as_user(A);
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, ''{"kind": "red"}'')', i)) like '%no such offer%', 'someone else refused');
  perform casino_test.as_user(L);
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%pick your bet%', 'the plain claim never pays it');
  foreach k in array array['{"kind":"straight","nums":[37]}', '{"kind":"straight","nums":[7,8]}', '{"kind":"straight"}', '{"kind":"straight","nums":[null]}', '{"kind":"split","nums":[1,5]}',
      '{"kind":"corner","nums":[3,4,6,7]}', '{"kind":"basket"}', '{}', '[]', 'null', '{"kind":"RED"}', '{"kind":"red","pocket":1}', '[{"kind":"red"},{"kind":"black"}]'] loop
    perform pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, %L)', i, k)) like 'casino: %', k || ' refused');
  end loop;
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, null)', i)) like '%unknown bet%', 'no bet refused');
  foreach k in array array['{"kind":"dozen"}', '{"kind":"dozen","n":4}', '{"kind":"column","n":0}', '{"kind":"column","n":null}'] loop
    perform pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, %L)', i, k)) like '%pick a %', k || ' refused');
  end loop;
  perform pg_temp.check((select status from public.casino_promo_offers where id = i) = 'offered' and pg_temp.bal(L) = b0, 'a refused bet leaves the spin unused');

  update public.casino_promo_offers set expires_at = now() - interval '1 second' where id = i;
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, ''{"kind": "red"}'')', i)) like '%expired%', 'expired refused');
  i := pg_temp.fresh(L);
  perform public.casino_promo_mark_sent(i, 'void');
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, ''{"kind": "red"}'')', i)) like '%withdrawn%', 'withdrawn refused');
  i := public.casino_promo_issue(L, 'free_chips', '{"amount": 500}', 's', 'w');
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, ''{"kind": "red"}'')', i)) like '%no such offer%', 'another kind of offer refused');
  perform public.casino_promo_mark_sent(i, 'void');
end $$;

-- ---------- the page: the card, a real random spin, no bet clock ----------
select pg_temp.fresh('11111111-1111-1111-1111-111111111111') as oid \gset
select pg_temp.bal('11111111-1111-1111-1111-111111111111') as b0 \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_offers()->'offers'->0) @> '{"kind": "free_roulette", "title": "The underground casino", "status": "offered"}'
  and public.casino_offers()->'offers'->0->>'line' like '%75,000%any one bet%2,625,000%', 'the Offers box shows it');
select public.casino_offer_roulette_spin(:oid, '{"kind": "straight", "nums": [17]}') as r \gset
select pg_temp.check((:'r'::jsonb->>'balance')::bigint - :b0 = (:'r'::jsonb->'offer'->>'paid')::bigint and (:'r'::jsonb->'offer'->>'paid')::int in (0, 2625000), 'a real spin adds up');
select pg_temp.check(public.casino_offers()->'offers'->0->'result' = :'r'::jsonb->'offer'->'result' and public.casino_offers()->>'clock' is null, 'refresh shows the same result, no bet clock');
select pg_temp.check(pg_temp.err($$public.casino_promo_issue_roulette('11111111-1111-1111-1111-111111111111', 75000, 'x')$$) like '%permission denied%'
  and pg_temp.err($$public.casino_promo_preview_roulette('11111111-1111-1111-1111-111111111111', 75000, 'x')$$) like '%permission denied%'
  and pg_temp.err($$public.casino_promo_roulette_resolve('11111111-1111-1111-1111-111111111111', 1, '{"kind":"red"}', 1)$$) like '%permission denied%', 'the page can''t issue one or pick the pocket');
reset role;
set role anon;
select pg_temp.check(pg_temp.err('public.casino_offer_roulette_spin(1, ''{"kind":"red"}'')') like '%permission denied%', 'signed out refused');
reset role;

-- ---------- giveaway caps: this offer is outside them, everybody else's stay ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint; b0 bigint; left0 bigint;
begin
  update public.casino_giveaway_cfg set value = 100 where key in ('day_cap', 'week_cap', 'player_day_cap');
  left0 := public.casino_giveaway_left(L);
  i := pg_temp.fresh(L); b0 := pg_temp.bal(L);
  perform public.casino_promo_roulette_resolve(L, i, '{"kind": "straight", "nums": [12]}', 12);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 2625000 and public.casino_giveaway_left(L) = left0, 'pays past the caps and uses none of them');
  i := public.casino_promo_issue(L, 'free_chips', '{"amount": 500}', 's', 'w');
  perform casino_test.as_user(L);
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%tapped out%', 'free chips still capped');
  perform public.casino_promo_mark_sent(i, 'void');
  update public.casino_giveaway_cfg set value = 1000000000 where key in ('day_cap', 'week_cap', 'player_day_cap');
end $$;

-- ---------- issue, validate, preview; never the runner's or the canary's ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint; b0 bigint; n bigint; led bigint; v jsonb;
begin
  i := pg_temp.fresh(L); b0 := pg_temp.bal(L); select max(id) into led from public.casino_ledger;
  perform pg_temp.check((select expires_at > now() + interval '71 hours' and team_id = 1 and source = 'promo' from public.casino_promo_offers where id = i), 'three days, on his team');
  perform pg_temp.check(pg_temp.err($q$public.casino_promo_issue_roulette('11111111-1111-1111-1111-111111111111', 75000, 'x')$q$) like '%already has%', 'one open at a time');
  v := public.casino_promo_validate(i);
  perform pg_temp.check(v @> '{"ok": true, "got": 75000}', 'validate: ' || v::text);
  perform pg_temp.check(pg_temp.bal(L) = b0 and (select max(id) from public.casino_ledger) = led and (select status from public.casino_promo_offers where id = i) = 'offered', 'validate leaves nothing');
  perform public.casino_promo_mark_sent(i, 'void');
  select count(*) into n from public.casino_promo_offers;
  v := public.casino_promo_preview_roulette(L, 75000, 'dry');
  perform pg_temp.check(v @> '{"ok": true}' and (select count(*) from public.casino_promo_offers) = n and pg_temp.bal(L) = b0, 'preview leaves nothing');
  perform pg_temp.check(pg_temp.err($q$public.casino_promo_issue_roulette('11111111-1111-1111-1111-111111111111', 75001, 'x')$q$) like '%out of bounds%'
    and pg_temp.err($q$public.casino_promo_issue_roulette('11111111-1111-1111-1111-111111111111', null, 'x')$q$) like '%out of bounds%'
    and pg_temp.err($q$public.casino_promo_issue_roulette('33333333-3333-3333-3333-333333333333', 75000, 'x')$q$) like '%no wallet%', 'bounds');
  perform pg_temp.check(not (public.casino_promo_kinds() ? 'free_roulette') and pg_temp.err($q$public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'free_roulette', '{"game":"roulette","stake":75000}', 's', 'w')$q$) like '%unknown offer kind%',
    'not a kind the runner can send');
  v := public.casino_promo_canary();
  perform pg_temp.check((v->>'ok')::boolean and not (v->'kinds' ? 'free_roulette'), 'the daily canary passes without it');
  perform pg_temp.check(public.casino_promo_bounds_ok('chips', '{"amount": 500}') and public.casino_promo_bounds_ok('chips', '{"grant": "diamond"}')
    and public.casino_promo_bounds_ok('chips', '{"top_to": 50000}') and not public.casino_promo_bounds_ok('chips', '{"amount": 30000}')
    and not public.casino_promo_bounds_ok('chips', '{"stake": 75000, "game": "roulette", "amount": 500}') , 'the other chip offers keep their bounds');
end $$;

-- ---------- the door: a bet like any other ----------
update public.casino_door_cfg set enabled = true where id;
select pg_temp.fresh('11111111-1111-1111-1111-111111111111') as oid \gset
create or replace function pg_temp.at_door(sid text) returns void language plpgsql as $$
begin
  perform set_config('request.path', '/rpc/casino_offer_roulette_spin', false);
  perform set_config('request.headers', '{"user-agent": "Mozilla/5.0 (iPhone) Safari"}', false);
  perform set_config('request.jwt.claims', format('{"sub": "11111111-1111-1111-1111-111111111111", "session_id": "%s"}', sid), false);
end $$;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.at_door('s1');
select pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, ''{"kind": "red"}'')', :oid)) like '%human%', 'no human pass refused');
select pg_temp.check((select status from public.casino_promo_offers where id = :oid) = 'offered', 'and the spin is still there');
select public.casino_human_grant('11111111-1111-1111-1111-111111111111', 's1', 'Mozilla/5.0 (iPhone) Safari');
update public.casino_human set verified_at = now() - interval '121 minutes' where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(pg_temp.err(format('public.casino_offer_roulette_spin(%s, ''{"kind": "red"}'')', :oid)) like '%human%', 'a stale pass refused: it counts as a bet');
select public.casino_human_grant('11111111-1111-1111-1111-111111111111', 's1', 'Mozilla/5.0 (iPhone) Safari');
select pg_temp.check((public.casino_offer_roulette_spin(:oid, '{"kind": "red"}')->>'ok')::boolean, 'with a pass it spins');
select set_config('request.path', '', false);
update public.casino_door_cfg set enabled = false where id;

-- ---------- two sessions at once: one spin, one payment, the same answer ----------
select pg_temp.fresh('11111111-1111-1111-1111-111111111111') as oid \gset
select pg_temp.bal('11111111-1111-1111-1111-111111111111') as b0 \gset
select format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()) as conn \gset
select dblink_connect('a', :'conn'), dblink_connect('b', :'conn');
select dblink_exec('a', 'begin');
create temp table ra as select * from dblink('a', format('select public.casino_promo_roulette_resolve(''11111111-1111-1111-1111-111111111111'', %s, ''{"kind":"red"}'', 1)', :oid)) t(r jsonb);
select dblink_send_query('b', format('select public.casino_promo_roulette_resolve(''11111111-1111-1111-1111-111111111111'', %s, ''{"kind":"black"}'', 2)', :oid));
select pg_sleep(0.4);
select pg_temp.check(dblink_is_busy('b') = 1, 'the second tap waits for the first');
select dblink_exec('a', 'commit');
create temp table rb as select * from dblink_get_result('b') t(r jsonb);
select pg_temp.check((select ra.r->'offer' = rb.r->'offer' and (rb.r->>'replay')::boolean and rb.r->'balance' = ra.r->'balance' from ra, rb)
  and pg_temp.bal('11111111-1111-1111-1111-111111111111') = :b0 + 75000, 'both get the same spin, paid once');
