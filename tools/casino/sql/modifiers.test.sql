-- The odds modifier (Diamond 5%, Black Diamond 10%, Vegas +2, Evil -2) on the
-- new games: it counts each play's NET win once (a whole roulette spin, a whole
-- craps roll, a whole blackjack hand with its side bets and insurance, a video
-- poker hand before any double up), and never touches a progressive jackpot.
-- Run with tools/casino/run.sh modifiers. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.bonus_rows(u uuid, g text) returns bigint language sql as $$
  select coalesce(sum((note->>'diamond_bonus')::bigint), 0) from public.casino_ledger where user_id = u and game = g $$;

select casino_test.as_user('11111111-1111-1111-1111-111111111111'), public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'), public.casino_enter();
-- L is Diamond (5%), L2 plays plain.
update public.casino_wallets set broke_grants = 225 where user_id = '11111111-1111-1111-1111-111111111111';
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 10000000, null);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 10000000, null);
select pg_temp.check((public.casino_tier('11111111-1111-1111-1111-111111111111')->>'pct')::int = 5, 'L is Diamond');

do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; L2 uuid := '44444444-4444-4444-4444-444444444444';
        r jsonb; b0 bigint; i int; st int[]; pay bigint; net bigint; tries int := 0;
begin
  -- ROULETTE: a hedge (red + black) that pays back its stake is no win: no bonus.
  b0 := pg_temp.bal(L);
  r := public.casino_roulette_resolve(L, 'european', '[{"kind": "red", "amount": 100}, {"kind": "black", "amount": 100}]', 1);
  perform pg_temp.check(pg_temp.bal(L) = b0 and pg_temp.bonus_rows(L, 'roulette') = 0, 'hedged spin: even, no bonus');
  -- straight 17 (36x back) + red (loses on black 17): net 3,600 - 200 = 3,400, bonus ceil(170) once.
  b0 := pg_temp.bal(L);
  r := public.casino_roulette_resolve(L, 'european', '[{"kind": "straight", "nums": [17], "amount": 100}, {"kind": "red", "amount": 100}]', 17);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 3400 + 170 and pg_temp.bonus_rows(L, 'roulette') = 170, 'roulette bonus on the spin net: ' || r::text);
  b0 := pg_temp.bal(L2);
  r := public.casino_roulette_resolve(L2, 'european', '[{"kind": "straight", "nums": [17], "amount": 100}, {"kind": "red", "amount": 100}]', 17);
  perform pg_temp.check(pg_temp.bal(L2) = b0 + 3400, 'plain player: no bonus');

  -- CRAPS: field 100 + any seven 100 on a 6-6: field wins, any seven loses; bonus on the roll's net.
  b0 := pg_temp.bal(L);
  r := public.casino_craps_resolve(L, '[{"kind": "field", "amount": 100}, {"kind": "any7", "amount": 100}]', 6, 6);
  net := (r->'last'->>'ret')::bigint - (r->'last'->>'stake')::bigint;
  perform pg_temp.check(net > 0 and pg_temp.bal(L) = b0 + net + ceil(net * 5 / 100.0)::bigint
    and pg_temp.bonus_rows(L, 'craps') = ceil(net * 5 / 100.0)::bigint, 'craps bonus on the roll net: ' || r::text);

  -- SLOTS: a winning spin gets ceil(5% of net); the jackpot pays no bonus.
  loop
    tries := tries + 1;
    st := array(select public.casino_rand_int(jsonb_array_length(public.casino_slot_machines()->'tailgate'->'reels'->k)) from generate_series(0, 4) k);
    pay := (public.casino_slot_play(public.casino_slot_machines()->'tailgate', 1000, st, true, true)->>'payout')::bigint;
    exit when pay > 1000 or tries > 5000;
  end loop;
  b0 := pg_temp.bal(L);
  r := public.casino_slot_resolve(L, 'tailgate', 1000, st, true);
  perform pg_temp.check((r->>'payout')::bigint > 1000, 'found a winning spin');
  perform pg_temp.check(pg_temp.bonus_rows(L, 'slots') = ceil(((r->>'payout')::bigint - 1000) * 5 / 100.0)::bigint,
    'slot bonus on the net: ' || pg_temp.bonus_rows(L, 'slots'));
  r := public.casino_jp_contribute(L, 'slots', 100, 'grand', 'crowns', 'tailgate');
  perform pg_temp.check((select note->>'diamond_bonus' from public.casino_ledger where user_id = L and game = 'jackpot' order by id desc limit 1) is null,
    'the Grand pays no odds bonus');

  -- VIDEO POKER: flush (6 a coin) on 5 x 10 = 300 back on a 50 bet; double it to 600; the bonus
  -- still counts the hand's own 250 net: ceil(12.5) = 13, not ceil(27.5).
  -- spades 2 4 6 8 J then whatever
  perform public.casino_vpx_start(L, 'job', 5, 10, array[1, 3, 5, 7, 10] || array(select c from generate_series(0, 51) c where c not in (1, 3, 5, 7, 10)));
  r := public.casino_vpx_finish(L, '{0,1,2,3,4}');
  perform pg_temp.check((r->>'pending')::bigint = 300 or (r->>'payout')::bigint = 300 or r::text like '%300%', 'flush pays 300: ' || r::text);
  r := public.casino_vpx_double_start(L, array[1, 0, 14, 27, 40]);   -- dealer shows a 2, every card beats it
  r := public.casino_vpx_double_pick(L, 0);
  b0 := pg_temp.bal(L);
  r := public.casino_vpx_collect_internal(L);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 600 + 13, 'double up keeps the hand''s own bonus (13): ' || (pg_temp.bal(L) - b0));
  -- a plain 300 collect for the same hand gets the same 13
  perform public.casino_vpx_start(L, 'job', 5, 10, array[1, 3, 5, 7, 10] || array(select c from generate_series(0, 51) c where c not in (1, 3, 5, 7, 10)));
  perform public.casino_vpx_finish(L, '{0,1,2,3,4}');
  b0 := pg_temp.bal(L);
  perform public.casino_vpx_collect_internal(L);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 300 + 13, 'collect 300 + 13');

  -- BLACKJACK: blackjack (A K) with a Perfect Pairs miss and a 21+3 flush... one settlement, one bonus.
  perform casino_test.as_user(L);
  perform public.casino_sit('blackjack', true);
  b0 := pg_temp.bal(L);
  -- A spades, up 5 spades, K spades, hole 10 hearts: blackjack pays 250; 21+3 = A K 5 of spades, a flush (5:1) on 20 = 120
  r := public.casino_bj_place2(L, 100, 20, 20, array[0, 4, 12, 22, 1, 1, 1, 1]);
  -- staked 140, back 250 + 120 = 370, net 230, bonus ceil(11.5) = 12
  perform pg_temp.check(pg_temp.bal(L) = b0 + 230 + 12, 'blackjack hand: one bonus on the hand net: ' || (pg_temp.bal(L) - b0));
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = L and game = 'blackjack' and note ? 'diamond_bonus') = 1,
    'one bonus row');
end $$;
select pg_temp.check(not exists (
  select 1 from public.casino_wallets w
   where w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), 'wallets = ledger sums');
select 'modifiers: all passed';
