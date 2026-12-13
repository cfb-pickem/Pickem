-- Picky's Diamond gift offer (20261213060000_casino_promo_diamond_gift.sql).
-- Run: tools/casino/run.sh diamond_gift
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;

-- L = Loser (team 1), B = Loser 2 (team 4)
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
reset role;
update public.casino_wallets set balance = 3210, broke_grants = 7 where user_id = '11111111-1111-1111-1111-111111111111';

select pg_temp.check(not public.casino_promo_bounds_ok('chips', '{"grant": "black"}'), 'only Diamond can be granted');
select pg_temp.check(not public.casino_promo_bounds_ok('chips', '{"grant": "diamond", "amount": 25000}'), 'no money riding along');
select pg_temp.check(public.casino_promo_bounds_ok('chips', '{"grant": "diamond"}'), 'the gift is in bounds');
select pg_temp.check(public.casino_promo_bounds_ok('chips', '{"amount": 500}') and public.casino_promo_bounds_ok('chips', '{"top_to": 50000}'),
                     'plain chips and the apology unchanged');

select public.casino_promo_issue_diamond_gift('11111111-1111-1111-1111-111111111111', 'Charlie: free Diamond') as gid \gset
update public.casino_promo_offers set sent_at = now(), send_status = 'delivered' where id = :gid;
select pg_temp.check((select (s->>'promos_7d')::int = 0 and s->>'last_promo' is null and not (s->>'open_offer')::boolean
                        from jsonb_array_elements(public.casino_promo_stats()) s
                       where s->>'user_id' = '11111111-1111-1111-1111-111111111111'), 'gift outside the weekly cap');

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_offers()->'offers'->0 @> '{"kind": "diamond_gift", "title": "Free Diamond Club membership", "status": "offered"}', 'the Offers box shows it');
select pg_temp.check(not (public.casino_status()->'diamond'->>'unlocked')::boolean, 'not a Diamond before claiming');
select pg_temp.check(public.casino_offer_redeem(:gid) @> '{"ok": true, "balance": 3210}', 'claim: no money moves');
select pg_temp.check((public.casino_status()->'diamond') @> '{"tier": "diamond", "unlocked": true, "seen": false, "reloads": 7, "granted": true, "pct": 5, "granted_why": "promo diamond gift"}',
                     'Diamond, takeover pending, real reload count kept');
select pg_temp.check((select x->>'tier' from jsonb_array_elements(public.casino_leaderboard()->'players') x where x->>'name' = 'Loser') = 'diamond',
                     'Leaderboard badge');
select pg_temp.check(pg_temp.err('public.casino_offer_redeem(' || :gid || ')') like '%already used%', 'claims once');
select pg_temp.check((public.casino_diamond_seen()->'diamond'->>'seen')::boolean, 'takeover marked seen');
reset role;
select pg_temp.check((select broke_grants = 7 and balance = 3210 from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111'), 'wallet untouched');
select pg_temp.check((select why = 'promo diamond gift' and team_id = 1 from public.casino_cheat_grants where user_id = '11111111-1111-1111-1111-111111111111'), 'one grant row');
select pg_temp.check(pg_temp.err('public.casino_promo_issue_diamond_gift(''11111111-1111-1111-1111-111111111111'', ''again'')') like '%already a Diamond%', 'no second gift');

-- someone else can't claim it, and the issuer is internal
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(pg_temp.err('public.casino_promo_issue_diamond_gift(''44444444-4444-4444-4444-444444444444'', ''x'')') like '%permission denied%', 'players cannot issue gifts');
reset role;
select public.casino_promo_issue_diamond_gift('44444444-4444-4444-4444-444444444444', 'b gift') as bid \gset
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.err('public.casino_offer_redeem(' || :bid || ')') like '%no such offer%', 'only its owner claims it');
reset role;
select pg_temp.check(not public.casino_is_diamond('44444444-4444-4444-4444-444444444444'), 'B still not a Diamond');
