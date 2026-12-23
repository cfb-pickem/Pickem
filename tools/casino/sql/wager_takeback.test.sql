-- The bonus clock counts chips really put in play (20261223160000_casino_money_fixes.sql): a race bet
-- cancelled, a craps bet taken down and hold'em chips cashed out after the buzzer are not wagers.
-- Plus: promo free spins in every room, and null arguments. Run: tools/casino/run.sh wager_takeback
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
\set u '''11111111-1111-1111-1111-111111111111'''
create or replace function pg_temp.bal() returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111' $$;
create or replace function pg_temp.set_bal(b bigint) returns void language sql as $$
  update public.casino_wallets set balance = b where user_id = '11111111-1111-1111-1111-111111111111' $$;
create or replace function pg_temp.claim(b bigint) returns bigint language plpgsql as $$
declare i bigint;
begin
  perform pg_temp.set_bal(b);
  i := public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'bounce_back',
         '{"amount": 20000, "loss": 80000, "wager": 20000, "wager_min": 10}', 'big_loss', 'test');
  perform public.casino_offer_redeem(i);
  return i;
end $$;
create or replace function pg_temp.buzzer(i bigint) returns void language sql as $$
  update public.casino_promo_offers set wager_until = now() where id = i $$;
create or replace function pg_temp.is(i bigint, w bigint, c bigint, what text) returns void language plpgsql as $$
declare o public.casino_promo_offers;
begin
  select * into o from public.casino_promo_offers where id = i;
  perform pg_temp.check(o.settled_at is not null and o.wagered = w and o.clawed = c and o.paid = 20000 - c,
    what || format(': wagered %s clawed %s paid %s settled %s', o.wagered, o.clawed, o.paid, o.settled_at));
end $$;
create or replace function pg_temp.bet(n bigint, g text) returns bigint language sql as $$
  select public.casino_take_bet('11111111-1111-1111-1111-111111111111', g, n, '{"what": "wager test"}') $$;
update public.casino_giveaway_cfg set value = 100000000 where key in ('day_cap', 'week_cap', 'player_day_cap');
select casino_test.as_user(:u), public.casino_enter();
select public.casino_sit('race', true);
select public.casino_race_state();

-- ---------- 1. race: add + cancel inside the clock ----------
select pg_temp.claim(100) as a \gset
select public.casino_race_add_bet('win', array[1], 20000);
select pg_temp.check(public.casino_offer_clock()->'clock' @> '{"wagered": 20000, "settled": false}', 'a bet he can still cancel does not close the clock');
select public.casino_race_cancel(0);
select pg_temp.check(public.casino_offer_clock()->'clock' @> '{"wagered": 0, "settled": false}', 'cancelled: back to 0');
select pg_temp.buzzer(:a);
select public.casino_promo_wager_settle(null);
select pg_temp.is(:a, 0, 20000, 'race cancel');
select pg_temp.check(pg_temp.bal() = 100, 'nothing kept');

-- ---------- 2. race: the bet stands at the buzzer (counts), then he takes it back ----------
select pg_temp.claim(100) as b \gset
select public.casino_race_add_bet('win', array[1], 15000);
select public.casino_race_add_bet('win', array[2], 5000);
select pg_temp.buzzer(:b);
select public.casino_promo_wager_settle(null);
select pg_temp.is(:b, 20000, 0, 'a bet waiting for its race at the buzzer counts');
select public.casino_race_add_bet('win', array[3], 100);
select public.casino_race_cancel(2);
select pg_temp.is(:b, 20000, 0, 'a later bet taken back is his own money');
select public.casino_race_cancel(1);
select pg_temp.is(:b, 15000, 5000, 'late cancel: that part goes back');
select pg_temp.check(pg_temp.bal() = 100, 'only the bonus chips went');
-- the rest runs: his, win or lose
select public.casino_race_resolve(t.id, array[1,2,3,4,5,6], null) from public.casino_tables t
  where t.id = (public.casino_my_seat(:u, 'race')).table_id;
select pg_temp.is(:b, 15000, 5000, 'the race that ran stays wagered');
update public.casino_tables set phase_at = now() - interval '1 minute' where id = (public.casino_my_seat(:u, 'race')).table_id;
select public.casino_race_state();

-- ---------- 3. taking back a bet from BEFORE the claim costs nothing ----------
select pg_temp.set_bal(5000);
select public.casino_race_add_bet('win', array[1], 5000);
select pg_temp.claim(0) as c \gset
select public.casino_race_cancel(0);
select pg_temp.bet(20000, 'slots');
select pg_temp.check(public.casino_offer_clock()->'clock' @> '{"wagered": 20000, "settled": true, "clawed": 0}', 'an old bet cancelled does not eat new wagers');

-- ---------- 4. craps: place + take down, inside the clock and after it ----------
select pg_temp.claim(100) as d \gset
select public.casino_craps_resolve(:u, '[{"kind": "place", "num": 6, "amount": 18000}]', 1, 1);
select pg_temp.check(public.casino_offer_clock()->'clock' @> '{"wagered": 18000, "settled": false}', 'craps place counts while it is up');
select public.casino_craps_take_down('place', 6);
select pg_temp.check(public.casino_offer_clock()->'clock' @> '{"wagered": 0}', 'taken down: 0');
select public.casino_craps_resolve(:u, '[{"kind": "place", "num": 6, "amount": 12000}, {"kind": "place", "num": 8, "amount": 6000}]', 1, 1);
select pg_temp.buzzer(:d);
select public.casino_promo_wager_settle(null);
select pg_temp.is(:d, 18000, 2000, 'place bets up at the buzzer count');
select public.casino_craps_take_down('place', 8);
select pg_temp.is(:d, 12000, 8000, 'taken down after the buzzer');
select pg_temp.check(pg_temp.bal() = 100, 'craps: 100 left in the wallet');
-- the 6 loses on a seven; new bets in play and down again are his own money
select pg_temp.set_bal(10000);
select public.casino_craps_resolve(:u, '[{"kind": "pass", "amount": 100}]', 2, 2);
select public.casino_craps_resolve(:u, '[{"kind": "place", "num": 5, "amount": 1000}]', 1, 1);
select public.casino_craps_take_down('place', 5);
select pg_temp.is(:d, 12000, 8000, 'his own bet up and down after the clock');
select public.casino_craps_resolve(:u, '[]', 3, 4);

-- ---------- 5. hold'em: chips parked over the buzzer ----------
create or replace function pg_temp.park(b bigint) returns bigint language plpgsql as $$
declare i bigint;
begin
  i := pg_temp.claim(b);
  perform public.casino_sit('holdem', false);
  perform public.casino_holdem_buyin(10000);
  return i;
end $$;
select pg_temp.park(100) as e \gset
select pg_temp.buzzer(:e);
select public.casino_promo_wager_settle(null);
select pg_temp.is(:e, 0, 10100, 'the wallet goes first');
select pg_temp.check(public.casino_offer_clock()->'clock' @> '{"settled": true}', 'the clock itself is done');
select pg_temp.set_bal(700);   -- won somewhere else meanwhile
select public.casino_holdem_stand();
select pg_temp.is(:e, 0, 20000, 'the rest when the chips come back');
select pg_temp.check(pg_temp.bal() = 800, 'his own 700 and the 100 he had are untouched: ' || pg_temp.bal());
select public.casino_sit('holdem', false);
select public.casino_holdem_buyin(800);
select public.casino_holdem_stand();
select pg_temp.check(pg_temp.bal() = 800, 'next time at the table: nothing owed');
-- he loses most of it at the table, tops up with his own money: only what survived is owed
select pg_temp.park(0) as f \gset
select pg_temp.buzzer(:f);
select public.casino_promo_wager_settle(null);
select pg_temp.is(:f, 0, 10000, 'wallet first');
update public.casino_seats set riding = 1000 where user_id = :u and game = 'holdem' and left_at is null;
select pg_temp.set_bal(5000);
select public.casino_holdem_buyin(5000);
select public.casino_holdem_stand();
select pg_temp.is(:f, 0, 11000, 'only the 1,000 left of them');
select pg_temp.check(pg_temp.bal() = 5000, 'his own 5,000 back');
-- all lost, seat kept, buys in again with his own money: nothing owed
select pg_temp.park(0) as g \gset
select pg_temp.buzzer(:g);
select public.casino_promo_wager_settle(null);
update public.casino_seats set riding = 0 where user_id = :u and game = 'holdem' and left_at is null;
select pg_temp.set_bal(1000);
select public.casino_holdem_buyin(1000);
select public.casino_holdem_stand();
select pg_temp.check(pg_temp.bal() = 1000, 'a busted stack is not chased');
-- a normal player: wagers it all, then plays hold'em
select pg_temp.claim(1000) as h \gset
select pg_temp.bet(20000, 'slots');
select public.casino_sit('holdem', false);
select public.casino_holdem_buyin(1000);
select public.casino_offer_clock();
select public.casino_holdem_stand();
select pg_temp.is(:h, 20000, 0, 'wagered in full');
select pg_temp.check(pg_temp.bal() = 1000, 'hold''em after a cleared bonus is untouched');

-- ---------- 6. free spins in every room ----------
do $$
declare rm text; i bigint; r jsonb; b0 bigint; uid uuid := '11111111-1111-1111-1111-111111111111';
begin
  foreach rm in array array['vegas', 'evil', 'tenm', 'high', 'main'] loop
    perform pg_temp.set_bal(12000000);
    insert into public.casino_vip (user_id, status, invite_no, paid_invite) values (uid, 'vegas', 9, 9)
      on conflict (user_id) do update set status = case rm when 'evil' then 'evil' else 'vegas' end, invite_no = 9, paid_invite = 9;
    update public.casino_wallets set broke_grants = case rm when 'high' then 500 else 0 end, room = rm where user_id = uid;
    perform pg_temp.check(public.casino_my_room(uid) = rm, 'he is in ' || rm);
    insert into public.casino_promo_offers (user_id, kind, mech, params, expires_at)
      values (uid, 'free_spins', 'free_spins', '{"spins": 1, "bet": 500}', now() + interval '3 days') returning id into i;
    perform public.casino_offer_redeem(i);
    b0 := pg_temp.bal();
    r := public.casino_promo_spin(i);
    perform pg_temp.check((r->>'spins_left')::int = 0 and pg_temp.bal() >= b0 and pg_temp.bal() - b0 = (r->>'won')::bigint, 'spun in ' || rm);
    perform pg_temp.check((select room from public.casino_wallets where user_id = uid) = rm, 'still in ' || rm);
  end loop;
end $$;

-- ---------- 6b. free spin answers: a clawback or a win boost landing in the spin (SLOTS-4, 15) ----------
create or replace function pg_temp.spins(n int) returns bigint language plpgsql as $$
declare i bigint;
begin
  insert into public.casino_promo_offers (user_id, kind, mech, params, expires_at)
    values ('11111111-1111-1111-1111-111111111111', 'free_spins', 'free_spins', jsonb_build_object('spins', n, 'bet', 1000), now() + interval '3 days') returning id into i;
  perform public.casino_offer_redeem(i);
  return i;
end $$;
-- stops that pay, on the main floor
select array[a, b, c] as winner from generate_series(0, array_length(public.casino_slots_strip(0), 1) - 1) a,
  generate_series(0, array_length(public.casino_slots_strip(1), 1) - 1) b, generate_series(0, array_length(public.casino_slots_strip(2), 1) - 1) c
 where public.casino_slots_pay(array[(public.casino_slots_strip(0))[a + 1], (public.casino_slots_strip(1))[b + 1], (public.casino_slots_strip(2))[c + 1]]) is not null
 order by a, b, c limit 1 \gset
update public.casino_vip set status = 'none' where user_id = :u;
update public.casino_wallets set room = 'main', broke_grants = 0 where user_id = :u;
select pg_temp.claim(100) as j \gset
select pg_temp.spins(2) as k \gset
select pg_temp.buzzer(:j);
create temp table sp as select public.casino_promo_spin_resolve(:u, :k, :'winner') r;
select pg_temp.is(:j, 0, 20000, 'the overdue clock settled at the spin');
select pg_temp.check((r->>'won')::bigint >= (r->>'payout')::bigint and (r->>'payout')::bigint > 0, 'the clawback is not this spin''s loss: ' || (r->>'won')) from sp;
select pg_temp.check((select paid from public.casino_promo_offers where id = :k) = (r->>'won')::bigint, 'paid = won') from sp;
select pg_temp.check((r->>'balance')::bigint = pg_temp.bal() and pg_temp.bal() = 100 + (r->>'won')::bigint, 'balance in the answer') from sp;
insert into public.casino_promo_offers (user_id, kind, mech, params, expires_at)
  values (:u, 'win_boost', 'win_boost', '{"pct": 50, "cap": 5000}', now() + interval '3 days') returning id as wb \gset
select public.casino_offer_redeem(:wb);
truncate sp; insert into sp select public.casino_promo_spin_resolve(:u, :k, :'winner');
select pg_temp.check((select status = 'used' and paid > 0 from public.casino_promo_offers where id = :wb), 'the boost fired');
select pg_temp.check((r->>'balance')::bigint = pg_temp.bal(), 'balance in the answer has the boost: ' || (r->>'balance') || ' / ' || pg_temp.bal()) from sp;

-- ---------- 7. null arguments ----------
do $$
declare c text; e text; n int := (select count(*) from public.casino_ledger);
begin
  foreach c in array array['public.casino_sit(null)', 'public.casino_offer_optout(null)',
    $q$public.casino_roulette_spin(null, '[{"kind": "red", "amount": 5}]')$q$, $q$public.casino_roulette_spin(null, null)$q$,
    $q$public.casino_roulette_spin('european', '[{"kind": "red"}]')$q$, $q$public.casino_roulette_spin('european', '[{"kind": "red", "amount": 5}, {"kind": "black"}]')$q$,
    $q$public.casino_roulette_spin('european', '[{"kind": "red", "amount": null}]')$q$, $q$public.casino_roulette_spin('european', '[null]')$q$] loop
    e := pg_temp.err(c);
    perform pg_temp.check(e like 'P0001 casino: %', c || ' -> ' || coalesce(e, 'accepted'));
  end loop;
  perform pg_temp.check(pg_temp.err($q$public.casino_roulette_spin('european', '[{"kind": "red"}]')$q$) like '%whole Picky Bucks%', 'a missing amount says so');
  perform pg_temp.check((select count(*) from public.casino_ledger) = n, 'no money moved');
end $$;
select 'wager_takeback: all passed';
