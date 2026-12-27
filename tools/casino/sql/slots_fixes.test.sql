-- Slot fixes from the 12-23 bug hunt: must-hit-by meters pay at most their cap and carry the rest
-- (SLOTS-5), and a classic spin's history row is that spin only (SLOTS-4).
-- Run with tools/casino/run.sh slots_fixes. Any exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.books() returns void language sql as $$
  select pg_temp.check(not exists (select 1 from public.casino_wallets w
    where w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), 'wallets = ledger sums'),
  pg_temp.check(not exists (select 1 from public.casino_jackpots where amount <> seeded + contributed - paid), 'meters = seeded + contributed - paid'),
  pg_temp.check((select coalesce(sum(delta), 0) from public.casino_ledger where game = 'jackpot')
    = (select coalesce(sum(amount), 0) from public.casino_jackpot_wins), 'jackpot ledger = wins')
$$;
insert into public.casino_wallets (user_id, balance) values ('44444444-4444-4444-4444-444444444444', 0);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 30000, null);

-- ---------- SLOTS-5 ----------
-- (one size for everybody, the way jackpot_sizes' off switch leaves it; the big sizes' own caps are in jackpot_sizes.test.sql)
update public.casino_jackpots_big set is_open = false where scale > 1;
create or replace function pg_temp.at(p_mini numeric, p_minor numeric) returns void language sql as $$
  update public.casino_jackpots set contributed = contributed + v - amount, amount = v, hit_at = must_hit_by
    from (values ('mini', p_mini), ('minor', p_minor)) x(t, v) where tier = t
$$;
do $$
declare uid uuid := '44444444-4444-4444-4444-444444444444'; w jsonb; m public.casino_jackpots; i int; v jsonb;
begin
  -- the biggest main-floor bet on both meters one short of the cap
  for i in 1 .. 200 loop
    perform pg_temp.at(2499, 24999);
    w := public.casino_jp_contribute(uid, 'slots', 50000);
    perform pg_temp.check(jsonb_path_query_array(w, '$[*].amount') = '[2500, 25000]', format('both pay exactly the cap: %s', w));
    select * into m from public.casino_jackpots where tier = 'mini';
    perform pg_temp.check(m.amount = 1000 + 149 and m.hit_at > m.amount and m.hit_at <= 2500, format('the other 149 start the next Mini: %s, hits at %s', m.amount, m.hit_at));
    select * into m from public.casino_jackpots where tier = 'minor';
    perform pg_temp.check(m.amount = 10000 + 124 and m.hit_at > m.amount and m.hit_at <= 25000, format('the other 124 start the next Minor: %s', m.amount));
  end loop;
  -- under the cap nothing changes: the whole meter pays and the fraction stays
  perform pg_temp.at(1800.5, 10000);
  update public.casino_jackpots set hit_at = 1801 where tier = 'mini';
  w := public.casino_jp_contribute(uid, 'slots', 1000);
  perform pg_temp.check(w->0->>'amount' = '1803' and (select amount from public.casino_jackpots where tier = 'mini') = 1000.5, format('under the cap: %s', w));
  -- a 3,000,000 Vegas bet puts 9,000 in the Mini: one capped win, the rest waits, never shown over the cap
  perform pg_temp.at(1000, 10000);
  w := public.casino_jp_contribute(uid, 'slots', 3000000);
  perform pg_temp.check(jsonb_array_length(w) = 1 and w->0->>'amount' = '2500', format('one capped Mini: %s', w));
  perform pg_temp.check((select amount from public.casino_jackpots where tier = 'mini') = 8500, 'the rest is kept');
  v := public.casino_jackpots_view()->'tiers'->0;
  perform pg_temp.check(v->>'amount' = '2500' and (v->>'exact')::numeric = 2500, format('the meter shows the cap: %s', v));
  w := public.casino_jp_contribute(uid, 'slots', 1);
  perform pg_temp.check(w->0->>'amount' = '2500', 'the next bet takes the one that is due');
  -- Major and Grand have no cap
  update public.casino_jackpots set contributed = contributed + 900000, amount = amount + 900000 where tier = 'major';
  w := public.casino_jp_contribute(uid, 'slots', 100, 'major');
  perform pg_temp.check((select (x->>'amount')::bigint from jsonb_array_elements(w) x where x->>'tier' = 'major') > 1000000, format('the Major pays its whole meter: %s', w));
  perform pg_temp.books();
end $$;

-- ---------- SLOTS-4 ----------
update public.casino_jackpots_big set is_open = true where scale > 1;
do $$
declare uid uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; h record; i int;
begin
  perform casino_test.as_user(uid);
  update public.casino_jackpots set hit_at = must_hit_by, amount = seed where must_hit_by is not null;   -- no mystery win in the way
  for i in 1 .. 20 loop
    -- a 20,000 bonus whose clock ran out with nothing bet: the next bet takes it back
    insert into public.casino_promo_offers (user_id, kind, mech, params, source, status, expires_at, wager_need, wager_mark, wager_until, paid)
    values (uid, 'bounce_back', 'chips', '{"amount":20000}', 'test', 'used', now() + interval '2 days', 20000,
            (select coalesce(max(id), 0) from public.casino_ledger), now() - interval '1 minute', 20000);
    perform public.casino_apply(uid, 'test', 20000, null);
    r := public.casino_slot_spin('classic', 100);
    select * into h from public.casino_results where user_id = uid order by id desc limit 1;
    perform pg_temp.check(h.payout = (r->>'payout')::bigint and (r->>'paid')::bigint = h.payout,
      format('spin %s paid %s, history says %s', i, r->>'payout', h.payout));
  end loop;
  perform pg_temp.check((select sum(clawed) from public.casino_promo_offers where user_id = uid) = 400000, 'every bonus was taken back');
end $$;
