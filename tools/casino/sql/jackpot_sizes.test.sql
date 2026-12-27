-- Mini and Minor by size of bet (20261227020000): a hit is an occasional treat at every bet, never routine.
-- Run with tools/casino/run.sh jackpot_sizes. Any exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
insert into public.casino_wallets (user_id, balance) values ('44444444-4444-4444-4444-444444444444', 0);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 100000000000, null);

-- ---------- the bug: 600,000 a pull took the Mini on every pull (10 of Charlie's 10, 12-27 04:44 UTC) ----------
do $$
declare uid uuid := '44444444-4444-4444-4444-444444444444'; b bigint; n int; hits int; low bigint;
begin
  foreach b in array array[600000, 1000, 25000, 100000, 5000000, 60000000]::bigint[] loop
    n := 1500; hits := 0; low := null;
    for i in 1 .. n loop
      select hits + count(*), least(low, min((x->>'amount')::bigint)) into hits, low
        from jsonb_array_elements(public.casino_jp_contribute(uid, 'slots', b)) x;
    end loop;
    raise notice 'bets of %: % jackpots in % pulls, smallest %', b, hits, n, low;
    perform pg_temp.check(hits <= n / 60, format('bets of %s: %s jackpots in %s pulls', b, hits, n));
    perform pg_temp.check(low is null or low >= b, format('bets of %s: a jackpot of %s is less than the bet', b, low));
  end loop;
end $$;

-- ---------- every bet has its own size; the edges; nothing over the top step is left out ----------
do $$
declare r record;
begin
  for r in select * from (values (1, 1), (1000, 1), (1001, 10), (10000, 10), (10001, 100), (100000, 100), (100001, 1000), (600000, 1000),
      (1000000, 1000), (1000001, 10000), (10000001, 100000), (100000001, 1000000), (5000000000, 1000000)) x(bet, want) loop
    perform pg_temp.check(public.casino_jp_scale(r.bet) = r.want, format('a bet of %s plays size %s', r.bet, public.casino_jp_scale(r.bet)));
  end loop;
  perform pg_temp.check((select count(*) = 12 and bool_and(seed = scale * case tier when 'mini' then 1000 else 10000 end and must_hit_by = seed * 5 / 2
    and max_bet = scale * 1000 and hit_at > seed and hit_at <= must_hit_by and rate = (select j.rate from public.casino_jackpots j where j.tier = b.tier))
    from public.casino_jackpots_big b), 'every size is the small pair times its scale, at the same rate');
end $$;

-- ---------- a bet feeds its own pair, the Major and the Grand, and no other; the cap holds and the rest is kept ----------
create or replace function pg_temp.books() returns void language sql as $$
  select pg_temp.check(not exists (select 1 from public.casino_wallets w
    where w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), 'wallets = ledger sums'),
  pg_temp.check(not exists (select 1 from public.casino_jackpots where amount <> seeded + contributed - paid)
    and not exists (select 1 from public.casino_jackpots_big where amount <> seeded + contributed - paid), 'meters = seeded + contributed - paid'),
  pg_temp.check((select sum(paid) from public.casino_jackpots) + (select sum(paid) from public.casino_jackpots_big)
    = (select coalesce(sum(amount), 0) from public.casino_jackpot_wins), 'meters paid = jackpot wins'),
  pg_temp.check((select coalesce(sum(delta), 0) from public.casino_ledger where game = 'jackpot')
    = (select coalesce(sum(amount), 0) from public.casino_jackpot_wins), 'jackpot ledger = wins')
$$;
do $$
declare uid uuid := '44444444-4444-4444-4444-444444444444'; before jsonb; after jsonb; w jsonb; m public.casino_jackpots_big; v jsonb;
begin
  update public.casino_jackpots_big set contributed = contributed + seed - amount, amount = seed, hit_at = must_hit_by where scale = 1000;
  select jsonb_object_agg(k, a) into before from (select scale || tier k, amount a from public.casino_jackpots_big union all select tier, amount from public.casino_jackpots) x;
  w := public.casino_jp_contribute(uid, 'slots', 600000);
  select jsonb_object_agg(k, a - (before->>k)::numeric) into after from (select scale || tier k, amount a from public.casino_jackpots_big union all select tier, amount from public.casino_jackpots) x
    where a <> (before->>k)::numeric;
  perform pg_temp.check(w = '[]' and after = '{"1000mini": 1800, "1000minor": 1500, "major": 1200, "grand": 1500}', format('a 600,000 bet fed %s', after));
  -- both due at once, 100 short of the cap
  update public.casino_jackpots_big set contributed = contributed + must_hit_by - 100 - amount, amount = must_hit_by - 100 where scale = 1000;
  w := public.casino_jp_contribute(uid, 'poker', 600000, 'major', 'crowns', 'job');
  perform pg_temp.check(jsonb_path_query_array(w, '$[*].tier') = '["mini", "minor", "major"]' and w->0->>'amount' = '2500000' and w->1->>'amount' = '25000000'
    and w->0->>'name' = 'Mini' and w->0->>'how' = 'mystery', format('both pay the cap, then the crowns: %s', w));
  select * into m from public.casino_jackpots_big where scale = 1000 and tier = 'mini';
  perform pg_temp.check(m.amount = 1000000 + 1700 and m.hit_at > m.amount and m.hit_at <= 2500000, format('the rest starts the next Mini: %s', m.amount));
  perform pg_temp.check((select count(*) = 1 from public.casino_jackpot_wins where amount = 25000000 and tier = 'minor' and bet = 600000 and game = 'poker'), 'the win is on the record');
  -- the biggest Minor's cap is past what an int holds
  update public.casino_jackpots_big set hit_at = amount where scale = 1000000;
  w := public.casino_jp_contribute(uid, 'slots', 2000000000);
  perform pg_temp.check(jsonb_array_length(w) = 2 and not exists (select 1 from public.casino_jackpots_big where hit_at <= amount or hit_at > must_hit_by), 'the biggest size draws again');
  -- a trillion a pull: past the biggest cap many times over, still capped, still kept, never an error
  for i in 1 .. 3 loop w := public.casino_jp_contribute(uid, 'slots', 1000000000000); end loop;
  perform pg_temp.check(w->0->>'amount' = '2500000000' and (select amount > must_hit_by from public.casino_jackpots_big where scale = 1000000 and tier = 'mini'), format('a trillion a pull: %s', w));
  -- the page sees every size and never a hidden hit point
  v := public.casino_jackpots_view();
  perform pg_temp.check(jsonb_array_length(v->'tiers') = 4 and jsonb_array_length(v->'sizes') = 6 and v::text not like '%hit_at%'
    and v->'sizes'->2->>'max_bet' = '1000000' and v->'sizes'->2->'tiers'->0->>'tier' = 'mini', format('the view: %s', v->'sizes'));
  perform pg_temp.books();
end $$;

-- ---------- two players on the same big Mini at the same moment: one win, the other plays on the new meter ----------
create extension if not exists dblink;
create or replace function casino_test.jp(p_uid uuid, p_bet bigint) returns jsonb language plpgsql as $$
declare w jsonb;
begin w := public.casino_jp_contribute(p_uid, 'slots', p_bet); perform pg_sleep(0.4); return w; end $$;
insert into public.casino_wallets (user_id, balance) values ('11111111-1111-1111-1111-111111111111', 0);
update public.casino_jackpots_big set hit_at = amount + 1 where scale = 1000 and tier = 'mini';
do $$
declare c text := format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database());
        a jsonb; b jsonb; s jsonb; w0 int := (select count(*) from public.casino_jackpot_wins);
begin
  perform dblink_connect('ca', c); perform dblink_connect('cb', c); perform dblink_connect('cs', c);
  perform dblink_send_query('ca', $q$select casino_test.jp('11111111-1111-1111-1111-111111111111', 600000)::text$q$);
  perform pg_sleep(0.1);
  perform dblink_send_query('cb', $q$select casino_test.jp('44444444-4444-4444-4444-444444444444', 600000)::text$q$);
  perform dblink_send_query('cs', $q$select casino_test.jp('44444444-4444-4444-4444-444444444444', 20)::text$q$);   -- and a small bet at the same time
  select x::jsonb into a from dblink_get_result('ca') t(x text);
  select x::jsonb into b from dblink_get_result('cb') t(x text);
  select x::jsonb into s from dblink_get_result('cs') t(x text);
  perform dblink_disconnect('ca'); perform dblink_disconnect('cb'); perform dblink_disconnect('cs');
  perform pg_temp.check(jsonb_array_length(a) + jsonb_array_length(b) = 1 and s is not null, format('one Mini between two: %s %s %s', a, b, s));
  perform pg_temp.check((select count(*) from public.casino_jackpot_wins) - w0 = 1 + jsonb_array_length(s), 'and one row for it');
  perform pg_temp.books();
end $$;

-- ---------- the switch: off = one size for everybody, as before; the big meters keep what's in them; on again carries on ----------
do $$
declare uid uuid := '44444444-4444-4444-4444-444444444444'; big numeric := (select sum(amount) from public.casino_jackpots_big); c numeric;
begin
  update public.casino_jackpots_big set is_open = false where scale > 1;
  select contributed into c from public.casino_jackpots where tier = 'mini';
  perform public.casino_jp_contribute(uid, 'slots', 600000);
  perform pg_temp.check((select contributed - c from public.casino_jackpots where tier = 'mini') = 1800 and public.casino_jackpots_view()->'sizes' = '[]'
    and (select sum(amount) from public.casino_jackpots_big) = big, 'off: everybody on the small pair, nothing lost');
  update public.casino_jackpots_big set is_open = true where scale > 1;
  perform pg_temp.check(public.casino_jp_scale(600000) = 1000, 'on again');
  perform pg_temp.books();
end $$;
