-- The public Leaderboard: casino_leaderboard() ranks every wallet with only the public fields; RLS unchanged.
-- Run with tools/casino/run.sh leaderboard. Any raised exception = FAIL.
-- Cast (tools/casino/mirror.sql): L = 1111 (team 1 'Loser'), L2 = 4444 (team 4 'Loser 2'), C = 6666 (commissioner).
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

-- Nobody has a wallet yet: an empty board.
select pg_temp.check(public.casino_leaderboard()->'players' = '[]'::jsonb, 'empty board');
select pg_temp.check((public.casino_leaderboard()->>'lord_at')::bigint = 1000000, 'lord_at');

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select casino_test.as_user('66666666-6666-6666-6666-666666666666'); select public.casino_enter();
reset role;

-- L hits the Picky jackpot (250x on 100: won 24,900 on top of the stake), then loses most of it.
select public.casino_slots_resolve('11111111-1111-1111-1111-111111111111', 100, array[11,3,13]);
select public.casino_take_bet('11111111-1111-1111-1111-111111111111', 'slots', 30000, '{"bet":30000}');
-- L2 goes broke and types the phrase twice.
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', -10000, null);
update public.casino_wallets set broke_grants = 2 where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'broke', 1000, null);
-- The commissioner rides a plain 10,000.

create or replace function pg_temp.row(b jsonb, tid bigint) returns jsonb language sql as $$
  select p from jsonb_array_elements(b->'players') p where (p->>'team_id')::bigint = tid
$$;

set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
do $$
declare b jsonb := public.casino_leaderboard(); l jsonb; l2 jsonb; c jsonb;
begin
  l := pg_temp.row(b, 1); l2 := pg_temp.row(b, 4); c := pg_temp.row(b, 5);
  perform pg_temp.check(jsonb_array_length(b->'players') = 3, 'three players');
  -- ranked by balance: C 10,000, L 4,900, L2 1,000
  perform pg_temp.check((select array_agg((p->>'team_id')::bigint order by (p->>'rank')::int)
                           from jsonb_array_elements(b->'players') p) = array[5, 1, 4]::bigint[], 'ranked by balance');
  perform pg_temp.check((l->>'balance')::bigint = 4900 and (l->>'peak')::bigint = 34900, 'L balance + peak ' || l::text);
  perform pg_temp.check((l->>'biggest_win')::bigint = 24900, 'L biggest win is the net jackpot ' || l::text);
  perform pg_temp.check((l->>'progress')::numeric = 0.49, 'L progress ' || l::text);
  perform pg_temp.check((l2->>'broke')::int = 2 and (l2->>'biggest_win')::bigint = 0 and (l2->>'peak')::bigint = 10000,
    'L2 broke twice, never won ' || l2::text);
  perform pg_temp.check((l2->>'is_me')::boolean and not (l->>'is_me')::boolean, 'is_me is the caller');
  perform pg_temp.check((c->>'commissioner')::boolean and not (l->>'commissioner')::boolean, 'commissioner marked');
  perform pg_temp.check(not (l->>'is_lord')::boolean and b->'lord' = 'null'::jsonb, 'no lord yet');
  -- only the public fields
  perform pg_temp.check((select array_agg(k order by k) from jsonb_object_keys(l) k) =
    array['balance','biggest_win','broke','commissioner','diamond','is_lord','is_me','name','peak','plays','progress','rank','team_id','tier'],
    'public fields only');
  perform pg_temp.check(b::text not like '%1111-1111%' and b::text not like '%4444-4444%', 'no user ids anywhere');
end $$;
-- RLS unchanged: still only your own wallet and ledger, still no writes.
select pg_temp.check((select count(*) from public.casino_wallets) = 1, 'own wallet only');
select pg_temp.check((select count(*) from public.casino_ledger where user_id <> '44444444-4444-4444-4444-444444444444') = 0, 'own ledger only');
do $$ begin update public.casino_wallets set balance = 5; raise exception 'FAIL: client updated wallet';
exception when insufficient_privilege then null; end $$;
reset role;

-- Anon can read the board too (balances are public), with is_me false.
set role anon;
select casino_test.as_user(null);
select pg_temp.check(jsonb_array_length(public.casino_leaderboard()->'players') = 3, 'anon reads the board');
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.casino_leaderboard()->'players') p
                                  where (p->>'is_me')::boolean), 'anon is nobody');
reset role;

-- The house (Picky): chips players lost minus chips they won, from the ledger. L's jackpot cost the house 24,900,
-- L's 30,000 stake went to the house: slots +5,100. Welcome gifts, refills and 'test' moves don't count.
select pg_temp.check(public.casino_leaderboard()->'house' = '{"net": 5100, "by_game": {"slots": 5100}}'::jsonb,
  'house net ' || (public.casino_leaderboard()->'house')::text);
-- A stake still riding (an open round) is the player's until it settles: by_game moves, net doesn't.
select public.casino_take_bet('66666666-6666-6666-6666-666666666666', 'blackjack', 500, null);
insert into public.casino_rounds (user_id, game, status, bet) values ('66666666-6666-6666-6666-666666666666', 'blackjack', 'open', 500);
select pg_temp.check((public.casino_leaderboard()->'house'->>'net')::bigint = 5100
  and (public.casino_leaderboard()->'house'->'by_game'->>'blackjack')::bigint = 500, 'riding stake not house money yet');
update public.casino_rounds set status = 'done', payout = 0 where game = 'blackjack';
select pg_temp.check((public.casino_leaderboard()->'house'->>'net')::bigint = 5600, 'settled loss is house money');
select pg_temp.check(public.casino_house() = public.casino_leaderboard()->'house', 'board and casino_house agree');
-- Put C back at 10,000 with a 'test' move (not play, so the house stays at 5,600) for the tie check below.
select public.casino_apply('66666666-6666-6666-6666-666666666666', 'test', 500, null);
select pg_temp.check((public.casino_house()->>'net')::bigint = 5600, 'test moves are not house money');
-- casino_house() itself is internal: the API roles only see it through the board.
set role anon;
do $$ begin perform public.casino_house(); raise exception 'FAIL: anon called casino_house';
exception when insufficient_privilege then null; end $$;
reset role;

-- Ties share a rank; the lord is marked; progress caps at 100.
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 1500000 - 4900, null);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 9000, null);
do $$
declare b jsonb := public.casino_leaderboard();
begin
  perform pg_temp.check((pg_temp.row(b, 1)->>'is_lord')::boolean and (b->'lord'->>'team_id')::bigint = 1, 'lord marked');
  perform pg_temp.check((pg_temp.row(b, 1)->>'progress')::numeric = 100, 'progress capped');
  perform pg_temp.check((pg_temp.row(b, 4)->>'rank')::int = 2 and (pg_temp.row(b, 5)->>'rank')::int = 2, 'tie shares rank 2');
end $$;
