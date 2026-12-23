-- The Vegas invite while money is riding, the Vegas / Evil table minimum, and
-- Picky's apology offer (20261213010000_casino_vegas_min_apology.sql).
-- Run: tools/casino/run.sh vegas_invite. Every statement commits on its own, so
-- the deferred VIP sync runs between them the way it does after a real bet.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.vip(u uuid) returns public.casino_vip language sql as $$
  select * from public.casino_vip where user_id = u $$;

-- A = Seeded (team 2), B = Loser 2 (team 4), L = Loser (team 1).
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
reset role;

-- MONEY RIDING NEVER CANCELS THE INVITE (B). Over 100,000 -> invited once.
update public.casino_wallets set balance = 100500 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'invited'
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).invite_no = 1, 'B invited');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_sit('blackjack', true);
reset role;
-- a 1,000 blackjack bet: wallet 99,500 + 1,000 on the felt (player 20 v dealer 17, hand still live)
select public.casino_bj_place('44444444-4444-4444-4444-444444444444', 1000, array[9, 8, 9, 7]);
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444') = 99500, 'bet taken from the wallet');
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'invited'
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).invite_no = 1, 'blackjack bet riding: still invited, same invite');
select public.casino_bj_move('44444444-4444-4444-4444-444444444444', 'stand');
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444') = 101500, '20 beats 17');
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).invite_no = 1, 'the win keeps the same invite');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_leave('blackjack');
reset role;
-- a 2,000 video poker deal (open until the draw): wallet 99,500 + 2,000 open
update public.casino_wallets set balance = 101500 where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_vpx_start('44444444-4444-4444-4444-444444444444', 'job', 5, 400, (select array_agg(g) from generate_series(0, 51) g));
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444') = 99500
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'invited'
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).invite_no = 1, 'video poker hand open: still invited');
select public.casino_vpx_finish('44444444-4444-4444-4444-444444444444', array[0, 1, 2, 3, 4]);
select public.casino_vpx_collect_internal('44444444-4444-4444-4444-444444444444');   -- a winner waits on collect / double up
-- craps chips stay on the felt between rolls: a 4 point keeps 3,000 riding
update public.casino_wallets set balance = 101000 where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_craps_resolve('44444444-4444-4444-4444-444444444444', '[{"kind": "pass", "amount": 3000}]', 2, 2);
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444') = 98000
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'invited', 'craps point on: still invited');
-- seven out: the 3,000 is gone and so is the invite (98,000 < 100,000)
select public.casino_craps_resolve('44444444-4444-4444-4444-444444444444', '[]', 3, 4);
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'none', 'lost under 100k: invite lapses');

-- THE TABLE MINIMUM (A in Vegas).
update public.casino_wallets set balance = 150000 where user_id = '22222222-2222-2222-2222-222222222222';
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.casino_status()->'diamond'->>'min_bet' = '1', 'main floor: no minimum');
select public.casino_vip_accept();
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "vegas", "min_bet": 5000, "max_bet": null}', 'the page sees the Vegas minimum and no max');
reset role;
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''22222222-2222-2222-2222-222222222222'', 4999, array[6, 2, 2])')
                     like '%Table minimum in Vegas is 5,000%', 'slots under 5,000 refused in Vegas');
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''22222222-2222-2222-2222-222222222222'', 5000, array[6, 2, 2])') is null, 'slots at 5,000 play');
select pg_temp.check(pg_temp.err('public.casino_craps_resolve(''22222222-2222-2222-2222-222222222222'', ''[{"kind": "pass", "amount": 1000}]'', 2, 2)')
                     like '%Table minimum in Vegas%', 'craps under 5,000 refused');
select public.casino_craps_resolve('22222222-2222-2222-2222-222222222222', '[{"kind": "pass", "amount": 5000}]', 2, 2);
select pg_temp.check(pg_temp.err('public.casino_craps_resolve(''22222222-2222-2222-2222-222222222222'', ''[{"kind": "odds", "target": "pass", "amount": 1000}]'', 6, 5)') is null,
                     'odds on top of 5,000 already riding are fine');
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select public.casino_sit('blackjack', true);
reset role;
select pg_temp.check(pg_temp.err('public.casino_bj_place(''22222222-2222-2222-2222-222222222222'', 4000, array[9, 0, 9, 7])')
                     like '%Table minimum in Vegas is 5,000%', 'blackjack under 5,000 refused');
-- dealer shows an ace: insurance (2,500) rides on a hand that met the minimum
select public.casino_bj_place('22222222-2222-2222-2222-222222222222', 5000, array[9, 0, 9, 7, 5]);
select pg_temp.check(pg_temp.err('public.casino_bj_move(''22222222-2222-2222-2222-222222222222'', ''insurance'')') is null,
                     'insurance under 5,000 is fine');
select pg_temp.check(public.casino_take_bet('22222222-2222-2222-2222-222222222222', 'race', 5000, null) > 0, 'a 5,000 race ticket');
select pg_temp.check(pg_temp.err('public.casino_take_bet(''22222222-2222-2222-2222-222222222222'', ''race'', 4999, null)') like '%Table minimum%', 'a 4,999 ticket refused');
select pg_temp.check(pg_temp.err('public.casino_take_bet(''22222222-2222-2222-2222-222222222222'', ''holdem'', 4000, ''{"what": "holdem buy-in"}'')') is null,
                     'hold''em has its own limits, the same in every room (20261223210000)');
-- Evil Picky's says its own name (B, dropped straight in)
update public.casino_wallets set balance = 200000 where user_id = '44444444-4444-4444-4444-444444444444';
update public.casino_vip set status = 'evil', evil_club_at = now() where user_id = '44444444-4444-4444-4444-444444444444';
update public.casino_wallets set room = 'evil' where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''44444444-4444-4444-4444-444444444444'', 100, array[6, 2, 2])')
                     like '%Table minimum in Evil Picky''s Casino is 5,000%', 'Evil minimum');
-- back on the main floor, 100 is a bet again
update public.casino_wallets set room = 'main' where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''44444444-4444-4444-4444-444444444444'', 100, array[6, 2, 2])') is null, 'main floor: 100 plays');

-- PICKY'S APOLOGY WITH THE INVITE (L): top up to 100,000, invite, no 50,000.
update public.casino_wallets set balance = 21728 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(pg_temp.err('public.casino_promo_issue_apology(''11111111-1111-1111-1111-111111111111'', 50000, true, ''x'')')
                     like '%at least 100,000%', 'an invite apology tops up to 100,000 or more');
select public.casino_promo_issue_apology('11111111-1111-1111-1111-111111111111', 100000, true, 'missed the invite') as aid \gset
update public.casino_promo_offers set sent_at = now(), send_status = 'delivered' where id = :aid;
select pg_temp.check((select (s->>'promos_7d')::int = 0 and s->>'last_promo' is null and not (s->>'open_offer')::boolean
                        from jsonb_array_elements(public.casino_promo_stats()) s
                       where s->>'user_id' = '11111111-1111-1111-1111-111111111111'), 'apology outside the weekly cap');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_offers()->'offers'->0 @> '{"kind": "apology", "title": "Sorry I messed up"}', 'the Offers box shows it');
select pg_temp.check((public.casino_offer_redeem(:aid)->>'balance')::bigint = 100000, 'claim: exactly 100,000');
reset role;
select pg_temp.check((select delta = 78272 and game = 'promo' and note->>'kind' = 'apology' from public.casino_ledger
                       where user_id = '11111111-1111-1111-1111-111111111111' order by id desc limit 1), 'one promo ledger row for the difference');
select pg_temp.check((pg_temp.vip('11111111-1111-1111-1111-111111111111')).status = 'invited'
                     and (pg_temp.vip('11111111-1111-1111-1111-111111111111')).paid_invite = (pg_temp.vip('11111111-1111-1111-1111-111111111111')).invite_no,
                     'invited at exactly 100,000, the gift already counted');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_status()->'diamond'->'vip' @> '{"status": "invited", "paid": true}', 'the page knows: no 50,000 to promise');
select pg_temp.check(pg_temp.err('public.casino_offer_redeem(' || :aid || ')') like '%already used%', 'claims once');
select pg_temp.check((public.casino_vip_accept()->>'balance')::bigint = 100000, 'accepting pays nothing more');
reset role;
select pg_temp.check((pg_temp.vip('11111111-1111-1111-1111-111111111111')).status = 'vegas', 'in Vegas');
select pg_temp.check(not exists (select 1 from public.casino_ledger where user_id = '11111111-1111-1111-1111-111111111111' and note ? 'vegas_gift'), 'no gift row');

-- PICKY'S APOLOGY WITHOUT THE INVITE (B): top up to 50,000, nothing else.
update public.casino_wallets set balance = 1000 where user_id = '44444444-4444-4444-4444-444444444444';
update public.casino_vip set status = 'none' where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_promo_issue_apology('44444444-4444-4444-4444-444444444444', 50000, false, 'sorry') as bid \gset
select pg_temp.check(public.casino_promo_redeem_core('44444444-4444-4444-4444-444444444444', :bid)->>'balance' = '50000', 'B claims: 50,000');
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'none', 'no invite under 100,000');
-- already over the line: the top-up is nothing
update public.casino_wallets set balance = 60000 where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_promo_issue_apology('44444444-4444-4444-4444-444444444444', 50000, false, 'sorry again') as cid \gset
select pg_temp.check((public.casino_promo_redeem_core('44444444-4444-4444-4444-444444444444', :cid)->'offer'->>'paid')::bigint = 0
                     and pg_temp.bal('44444444-4444-4444-4444-444444444444') = 60000, 'nothing to top up, nothing paid');
