-- Bounce-back wagering clock (20261213080000_casino_promo_wager_clock.sql). Run: tools/casino/run.sh wager_clock
-- Accept pays 20,000 and starts a 10-minute clock; wager 20,000 in time and it's kept, otherwise the
-- unwagered part goes back (never more than the wallet holds). Each statement is its own transaction,
-- so "the clock ran out" = set wager_until to this statement's now(): bets in earlier statements are
-- before the buzzer, bets in later ones are after it.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.offer(i bigint) returns public.casino_promo_offers language sql as $$
  select * from public.casino_promo_offers where id = i $$;
-- a fresh bounce-back for L on a wallet of b, redeemed through the page RPC as L
create or replace function pg_temp.fresh(b bigint, extra jsonb default '{}') returns bigint language plpgsql as $$
declare i bigint;
begin
  update public.casino_wallets set balance = b where user_id = '11111111-1111-1111-1111-111111111111';
  i := public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'bounce_back',
         '{"amount": 20000, "loss": 80000, "wager": 20000, "wager_min": 10}'::jsonb || extra, 'big_loss', 'test');
  return i;
end $$;
create or replace function pg_temp.bet(n bigint, g text default 'slots') returns bigint language sql as $$
  select public.casino_take_bet('11111111-1111-1111-1111-111111111111', g, n, '{"what": "wager test"}') $$;
create or replace function pg_temp.buzzer(i bigint) returns void language sql as $$
  update public.casino_promo_offers set wager_until = now() where id = i $$;
grant execute on function pg_temp.bal(uuid) to authenticated;

-- The house giveaway budget (20261213071500) would refuse the 2nd 20,000 of the day: lift it for the clock
-- checks, put it back for section 8.
update public.casino_giveaway_cfg set value = 100000000 where key in ('day_cap', 'week_cap', 'player_day_cap');

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('22222222-2222-2222-2222-222222222222'); select public.casino_enter();
reset role;

-- bounds
select pg_temp.check(public.casino_promo_bounds_ok('chips', '{"amount": 20000, "wager": 20000, "wager_min": 10}'), 'the bounce-back is in bounds');
select pg_temp.check(not public.casino_promo_bounds_ok('chips', '{"amount": 20000, "wager": 30000, "wager_min": 10}'), 'wager over the amount refused');
select pg_temp.check(not public.casino_promo_bounds_ok('chips', '{"amount": 20000, "wager": 20000}'), 'a wager needs a clock');
select pg_temp.check(not public.casino_promo_bounds_ok('chips', '{"amount": 20000, "wager": 20000, "wager_min": 0}'), 'zero-minute clock refused');
select pg_temp.check(public.casino_promo_bounds_ok('chips', '{"amount": 500}'), 'plain chips unchanged');

-- ---------- 1. accept starts the clock ----------
select pg_temp.fresh(1000) as a \gset
select pg_temp.check((pg_temp.offer(:a)).wager_until is null, 'no clock before accepting');
select pg_temp.bet(500);   -- a bet BEFORE accepting never counts
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_offers()->'offers'->0->>'line' like '%10 minutes to put all of it in play%', 'offer line says the catch');
select pg_temp.check((public.casino_offer_redeem(:a)->>'balance')::bigint = 20500, 'accept pays 20,000');
reset role;
select pg_temp.check((select wager_need = 20000 and wager_until between now() + interval '9 minutes 50 seconds' and now() + interval '10 minutes'
                             and settled_at is null and status = 'used' and paid = 20000 from public.casino_promo_offers where id = :a),
                     'clock: 20,000 within 10 minutes');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_offer_clock()->'clock') @> '{"need": 20000, "wagered": 0, "settled": false}', 'page sees the clock at 0 of 20,000');
select pg_temp.check((public.casino_offers()->'clock') @> '{"need": 20000, "wagered": 0}', 'offers box carries the clock');
select pg_temp.check(pg_temp.err('public.casino_promo_wager_settle(null)') like '%permission denied%', 'players cannot settle');
reset role;

-- ---------- 2. full wager in time keeps it (closes early) ----------
select pg_temp.bet(15000, 'slots');
select pg_temp.bet(3000, 'blackjack');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_offer_clock()->'clock') @> '{"wagered": 18000, "settled": false}', 'progress 18,000 of 20,000');
reset role;
select pg_temp.bet(2000, 'race');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_offer_clock()->'clock') @> '{"wagered": 20000, "settled": true, "clawed": 0}', 'full wager: kept, closed early');
reset role;
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 500, 'nothing taken back');
select pg_temp.check((select count(*) = 0 from public.casino_ledger where note->>'what' = 'unwagered bonus' and note->>'offer' = :'a'), 'no claw-back row');

-- ---------- 3. partial wager claws back the rest ----------
select pg_temp.fresh(1000) as b \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_offer_redeem(:b);
reset role;
select pg_temp.bet(8000, 'roulette');
select pg_temp.buzzer(:b);
select pg_temp.check(public.casino_promo_sweep() @> '{"clocks_settled": 1}', 'the sweep settles it');
select pg_temp.check((select wagered = 8000 and clawed = 12000 and paid = 8000 and settled_at is not null from public.casino_promo_offers where id = :b), 'partial: 12,000 back');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'wallet 13,000 -> 1,000');
select pg_temp.check((select delta = -12000 and game = 'promo' and balance_after = 1000 from public.casino_ledger
                       where note->>'what' = 'unwagered bonus' and note->>'offer' = :'b'), 'a normal ledger row');
select pg_temp.check(public.casino_promo_wager_settle(null) = 0, 'settles once');

-- ---------- 4. no wager claws back all 20,000 ----------
select pg_temp.fresh(1000) as c \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_offer_redeem(:c);
reset role;
select pg_temp.buzzer(:c);
select pg_temp.check(public.casino_promo_wager_settle(null) = 1, 'cron settle');
select pg_temp.check((select wagered = 0 and clawed = 20000 and paid = 0 from public.casino_promo_offers where id = :c), 'none: 20,000 back');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'back to 1,000');
-- the page's own read settles too, and its balance is the one after the claw-back
select pg_temp.fresh(1000) as c2 \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_offer_redeem(:c2);
reset role;
select pg_temp.buzzer(:c2);
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_offer_clock() @> '{"balance": 1000, "clock": {"settled": true, "clawed": 20000}}', 'casino_offer_clock: settled, balance after the claw-back');
reset role;

-- ---------- 5. never below 0: claw = least(unwagered, balance) ----------
select pg_temp.fresh(0) as d \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_offer_redeem(:d);
reset role;
select pg_temp.bet(5000, 'craps');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'robbery', -12000, '{"what": "robbed"}');  -- not a wager
select pg_temp.buzzer(:d);
select public.casino_promo_wager_settle(null);
select pg_temp.check((select wagered = 5000 and clawed = 3000 from public.casino_promo_offers where id = :d), 'owes 15,000, only 3,000 there');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 0, 'wallet at 0, not below');

-- ---------- 6. next action: a bet after the buzzer settles first ----------
select pg_temp.fresh(3000) as e \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_offer_redeem(:e);
reset role;
select pg_temp.bet(4000, 'craps');    -- in time: counts
select pg_temp.bet(1000, 'holdem');   -- a hold'em buy-in comes back on cash-out: doesn't count
select pg_temp.buzzer(:e);
select pg_temp.check(pg_temp.bet(1000, 'slots') = 1000, 'late bet: 16,000 back first, then the bet (18,000 - 16,000 - 1,000)');
select pg_temp.check((select wagered = 4000 and clawed = 16000 from public.casino_promo_offers where id = :e), 'late bet did not count');
select pg_temp.err('pg_temp.bet(999999)') as refused \gset
select pg_temp.check(:'refused' like 'casino:%', 'a refused bet: ' || :'refused');

-- ---------- 7. Steve: open till his next visit, pops up, outside the cap ----------
select pg_temp.fresh(1000, '{"until_visit": true, "pop": true, "budget_exempt": true}') as f \gset
update public.casino_promo_offers set expires_at = '2099-01-01', sent_at = now(), send_status = 'delivered' where id = :f;
select pg_temp.check(public.casino_promo_expire(null) >= 0 and (pg_temp.offer(:f)).status = 'offered', 'no expiry before the visit');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((select x @> '{"pop": true, "status": "offered"}' from jsonb_array_elements(public.casino_offers()->'offers') x where (x->>'id')::bigint = :f),
                     'next visit: it pops up to accept');
reset role;
select pg_temp.check((select expires_at between now() + interval '71 hours' and now() + interval '72 hours' and not (params ? 'until_visit') and opened_at is not null
                        from public.casino_promo_offers where id = :f), 'that visit starts the normal 72 h');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_offer_redeem(:f)->'offer') @> '{"pop": false, "status": "used"}', 'claimed: no more popup');
reset role;
select pg_temp.check((pg_temp.offer(:f)).wager_until is not null, 'Steve gets the same clock');

-- someone else can't see or claim it
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.casino_offer_clock()->'clock' = 'null'::jsonb or public.casino_offer_clock()->>'clock' is null, 'B has no clock');
reset role;

-- ---------- 8. the giveaway budget: a normal bounce-back respects it, Steve's (budget_exempt) doesn't ----------
update public.casino_giveaway_cfg set value = 0 where key = 'player_day_cap';
select pg_temp.fresh(1000) as g \gset
select pg_temp.fresh(1000, '{"budget_exempt": true}') as h \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.err('public.casino_offer_redeem(' || :g || ')') like '%tapped out%', 'over budget: the bounce-back is refused');
reset role;
select pg_temp.check((pg_temp.offer(:g)).status = 'offered' and (pg_temp.offer(:g)).wager_until is null, '... stays claimable, no clock');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_offer_redeem(:h)->>'balance')::bigint = 21000, 'Charlie-ordered (budget_exempt): paid anyway');
reset role;
select pg_temp.check((pg_temp.offer(:h)).wager_until is not null, '... with the clock');

-- canary still green with the new bounce-back params
select pg_temp.check((public.casino_promo_canary()->>'ok')::boolean, 'canary ok');
