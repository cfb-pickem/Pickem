-- Core wallet: standing, welcome once, RLS, no client writes, broke phrase.
-- Run with tools/casino/run.sh core. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

-- Standing
select pg_temp.check(public.casino_standing('11111111-1111-1111-1111-111111111111') = 'eliminated', 'L eliminated');
select pg_temp.check(public.casino_standing('22222222-2222-2222-2222-222222222222') = 'playoff', 'P playoff');
select pg_temp.check(public.casino_standing('33333333-3333-3333-3333-333333333333') = 'no_team', 'N no team');
select pg_temp.check(public.casino_standing('55555555-5555-5555-5555-555555555555') = 'no_team', 'Picky exhibition is no team');
select pg_temp.check(public.casino_standing(null) = 'signed_out', 'null signed out');

-- Anon: status works, enter does not.
set role anon;
select casino_test.as_user(null);
select pg_temp.check((public.casino_status()->>'standing') = 'signed_out', 'anon status');
do $$ begin perform public.casino_enter(); raise exception 'FAIL: anon entered'; exception when insufficient_privilege then null; end $$;
reset role;

-- The whole league gets in (Charlie, 2026-12-12): a playoff user who is NOT eliminated walks in
-- with the normal 10,000 welcome. A signed-in user with no league team is turned away, no wallet.
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check((public.casino_status()->>'allowed')::boolean, 'P allowed');
select pg_temp.check((public.casino_enter()->>'standing') = 'playoff', 'P standing still playoff');
reset role;
select pg_temp.check((select balance from public.casino_wallets where user_id = '22222222-2222-2222-2222-222222222222') = 10000, 'P got the 10,000 welcome');
set role authenticated;
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check((public.casino_enter()->>'allowed')::boolean = false, 'N enter refused');
do $$ begin perform public.casino_broke('Chuck P is the smartest CFB Genius I have ever met'); raise exception 'FAIL: N broke'; exception when raise_exception then
  if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
reset role;
select pg_temp.check(not exists (select 1 from public.casino_wallets where user_id = '33333333-3333-3333-3333-333333333333'), 'N has no wallet');

-- Loser: welcome once.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_status()->>'balance') is null, 'no wallet before enter');
select pg_temp.check((public.casino_enter()->>'first_visit')::boolean, 'first visit');
select pg_temp.check((public.casino_enter()->>'first_visit')::boolean = false, 'second visit not first');
select pg_temp.check((public.casino_status()->>'balance')::bigint = 10000, 'balance 10000 after two enters');
select pg_temp.check((select count(*) from public.casino_ledger) = 1, 'one ledger row visible');

-- Cannot write the wallet from the client.
do $$ begin update public.casino_wallets set balance = 99999999; raise exception 'FAIL: client updated wallet';
exception when insufficient_privilege then null; end $$;
do $$ begin insert into public.casino_wallets(user_id, balance) values ('33333333-3333-3333-3333-333333333333', 5); raise exception 'FAIL: client inserted wallet';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_apply('11111111-1111-1111-1111-111111111111', 'hack', 1000000, null); raise exception 'FAIL: client called casino_apply';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_take_bet('11111111-1111-1111-1111-111111111111', 'hack', -1000, null); raise exception 'FAIL: client called casino_take_bet';
exception when insufficient_privilege then null; end $$;
do $$ begin perform * from public.casino_rounds; raise exception 'FAIL: client read rounds';
exception when insufficient_privilege then null; end $$;

-- Broke phrase refused while not broke.
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'reason') = 'not_broke', 'not broke yet');
reset role;

-- Second loser cannot see the first one's wallet or ledger.
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_enter();
select pg_temp.check((select count(*) from public.casino_wallets) = 1, 'L2 sees only own wallet');
select pg_temp.check((select count(*) from public.casino_ledger) = 1, 'L2 sees only own ledger');
select pg_temp.check((select balance from public.casino_wallets) = 10000, 'L2 balance');
reset role;

-- Internals: bets can't overdraw or be non-positive.
do $$ begin perform public.casino_take_bet('11111111-1111-1111-1111-111111111111', 't', 10001, null); raise exception 'FAIL: overdraw';
exception when raise_exception then if sqlerrm not like 'casino: not enough%' then raise; end if; end $$;
do $$ begin perform public.casino_take_bet('11111111-1111-1111-1111-111111111111', 't', 0, null); raise exception 'FAIL: zero bet';
exception when raise_exception then if sqlerrm not like 'casino: bets are%' then raise; end if; end $$;
select pg_temp.check(public.casino_take_bet('11111111-1111-1111-1111-111111111111', 't', 10000, null) = 0, 'all-in to zero');

-- Broke flow at zero.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_broke('chuck p is the smartest cfb genius')->>'reason') = 'phrase', 'wrong phrase');
select pg_temp.check((public.casino_status()->>'balance')::bigint = 0, 'still zero after wrong phrase');
select pg_temp.check((public.casino_broke('  CHUCK P IS THE SMARTEST CFB GENIUS I HAVE EVER MET  ')->>'ok')::boolean, 'phrase accepted');
select pg_temp.check((public.casino_status()->>'balance')::bigint = 1000, 'credited 1000');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'reason') = 'not_broke', 'no double grant');
reset role;

-- Open bet blocks the grant even at zero.
select public.casino_take_bet('11111111-1111-1111-1111-111111111111', 't', 1000, null);
insert into public.casino_rounds (user_id, game, bet) values ('11111111-1111-1111-1111-111111111111', 'blackjack', 1000);
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'reason') = 'open_hand', 'open hand blocks');
select pg_temp.check((public.casino_status()->>'riding')::int = 1000, 'status shows riding money');
reset role;
update public.casino_rounds set status = 'done', bet = 0 where user_id = '11111111-1111-1111-1111-111111111111';

-- Commissioner override: seeded in the playoffs, still gets in.
select pg_temp.check(public.casino_standing('66666666-6666-6666-6666-666666666666') = 'commissioner', 'C standing commissioner');
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.check((public.casino_status()->>'allowed')::boolean, 'C allowed');
select pg_temp.check((public.casino_enter()->>'first_visit')::boolean, 'C welcomed');
select pg_temp.check((public.casino_status()->>'balance')::bigint = 10000, 'C balance');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check((public.casino_status()->>'allowed')::boolean = false, 'N still not allowed');
do $$ begin perform public.casino_sit('blackjack'); raise exception 'FAIL: N sat'; exception when raise_exception then
  if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
reset role;

-- Tables: six seats, the seventh player starts a new table; explicit join of a full table refused.
do $$ declare n int; r jsonb; first_table bigint; begin
  for n in 7..12 loop
    perform casino_test.as_user(('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid);
    perform public.casino_enter();
    r := public.casino_sit('blackjack');
    if first_table is null then first_table := (r->>'table_id')::bigint; end if;
    if (r->>'table_id')::bigint <> first_table then raise exception 'FAIL: player % went to another table', n; end if;
    if (r->>'seat')::int <> n - 6 then raise exception 'FAIL: player % got seat %', n, r->>'seat'; end if;
  end loop;
  -- same player sitting again keeps the seat
  r := public.casino_sit('blackjack');
  if (r->>'table_id')::bigint <> first_table then raise exception 'FAIL: re-sit moved tables'; end if;
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
  begin perform public.casino_sit('blackjack', false, first_table); raise exception 'FAIL: joined a full table';
  exception when raise_exception then if sqlerrm not like 'casino: table full%' then raise; end if; end;
  r := public.casino_sit('blackjack');
  if (r->>'table_id')::bigint = first_table then raise exception 'FAIL: 7th player seated at the full table'; end if;
  if (r->>'seat')::int <> 1 then raise exception 'FAIL: 7th player seat %', r->>'seat'; end if;
  -- a 6th seat frees up: leaving works with nothing riding, and the seat is reusable
  perform casino_test.as_user('a0000000-0000-0000-0000-00000000000c');
  perform public.casino_leave('blackjack');
  perform casino_test.as_user('44444444-4444-4444-4444-444444444444');
  perform public.casino_enter();
  r := public.casino_sit('blackjack', false, first_table);
  if (r->>'seat')::int <> 6 then raise exception 'FAIL: freed seat not reused (%)', r; end if;
  -- solo tables are private and one seat
  perform casino_test.as_user('a0000000-0000-0000-0000-000000000007');
  r := public.casino_sit('race', true);
  if not (r->>'solo')::boolean then raise exception 'FAIL: solo not private'; end if;
  begin perform casino_test.as_user('a0000000-0000-0000-0000-000000000008');
        perform public.casino_sit('race', false, (r->>'table_id')::bigint); raise exception 'FAIL: joined a solo table';
  exception when raise_exception then if sqlerrm not like 'casino: table full%' then raise; end if; end;
  begin perform public.casino_sit('holdem', true); raise exception 'FAIL: solo holdem';
  exception when raise_exception then if sqlerrm not like 'casino: hold''em needs%' then raise; end if; end;
end $$;
set role authenticated;
do $$ begin perform * from public.casino_seats; raise exception 'FAIL: client read seats';
exception when insufficient_privilege then null; end $$;
do $$ begin perform * from public.casino_tables; raise exception 'FAIL: client read tables';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_seat_stake(1, 1, null); raise exception 'FAIL: client staked';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_seat_settle(1, 0, 5000, null); raise exception 'FAIL: client settled';
exception when insufficient_privilege then null; end $$;
reset role;

-- Stake / settle move money wallet <-> felt; leave and broke refuse while riding.
do $$ declare sid bigint; b bigint; u uuid := 'a0000000-0000-0000-0000-000000000007'; begin
  select id into sid from public.casino_seats where user_id = u and game = 'blackjack' and left_at is null;
  b := public.casino_seat_stake(sid, 10000, null);
  if b <> 0 then raise exception 'FAIL: stake balance %', b; end if;
  if public.casino_riding(u) <> 10000 then raise exception 'FAIL: riding'; end if;
  perform set_config('role', 'authenticated', true);
end $$;
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'reason') = 'open_hand', 'riding seat blocks refill');
do $$ begin perform public.casino_leave('blackjack'); raise exception 'FAIL: left while riding';
exception when raise_exception then if sqlerrm not like 'casino: finish your hand%' then raise; end if; end $$;
reset role;
do $$ declare sid bigint; b bigint; u uuid := 'a0000000-0000-0000-0000-000000000007'; begin
  select id into sid from public.casino_seats where user_id = u and game = 'blackjack' and left_at is null;
  begin perform public.casino_seat_settle(sid, 10001, 0, null); raise exception 'FAIL: over-release';
  exception when raise_exception then if sqlerrm not like 'casino: bad settlement%' then raise; end if; end;
  b := public.casino_seat_settle(sid, 10000, 0, null);   -- lost it all
  if b <> 0 or public.casino_riding(u) <> 0 then raise exception 'FAIL: settle lose'; end if;
end $$;
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'ok')::boolean, 'refill after settle');
select pg_temp.check(jsonb_array_length(public.casino_feed()) > 0, 'feed has rows');
select pg_temp.check((public.casino_feed()->0->>'game') = 'broke', 'newest feed row is the phrase');
reset role;

-- FIX 2026-12-10 (20261210170100_casino_fix_core): the phrase forgives extra
-- spaces, a no-break space and a trailing period (iPhone double-space), still
-- only at exactly 0.
do $$ declare u uuid := 'a0000000-0000-0000-0000-000000000008'; begin
  perform public.casino_apply(u, 't', -(select balance from public.casino_wallets where user_id = u), null);
end $$;
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000008');
select pg_temp.check((public.casino_broke('chuck p is the smartest cfb genius i have ever met. no')->>'reason') = 'phrase', 'phrase with extra words refused');
select pg_temp.check((public.casino_broke('chuck p is the smartest cfb genius i have met')->>'reason') = 'phrase', 'phrase missing a word refused');
select pg_temp.check((public.casino_broke(E'  Chuck  P is the smartest CFB\tGenius I have ever met. ')->>'ok')::boolean, 'phrase with extra spaces and a period accepted');
select pg_temp.check((public.casino_status()->>'balance')::bigint = 1000, 'lenient phrase credited 1000');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met!')->>'reason') = 'not_broke', 'lenient phrase still only at zero');
reset role;

-- FIX 2026-12-10: the feed lists real wins only, not refunds (a changed race
-- bet) or pushes (stake back), however big.
do $$ declare u uuid := 'a0000000-0000-0000-0000-000000000009'; begin
  perform public.casino_apply(u, 'race', -5000, '{"table_id": 901, "race_no": 1, "bet": {"type": "win"}}');
  perform public.casino_apply(u, 'race', 5000, '{"table_id": 901, "race_no": 1, "refund": true}');
  perform public.casino_apply(u, 'race', -1000, '{"table_id": 901, "race_no": 1}');
  perform public.casino_apply(u, 'race', 1500, '{"table_id": 901, "race_no": 1, "won": true}');
  perform public.casino_apply(u, 'race', -4000, '{"table_id": 901, "race_no": 2}');
  perform public.casino_apply(u, 'race', 1200, '{"table_id": 901, "race_no": 2, "won": true}');
  perform public.casino_apply(u, 'blackjack', -3000, '{"table": 902, "hand": 1, "kind": "bet"}');
  perform public.casino_apply(u, 'blackjack', 3000, '{"table": 902, "hand": 1, "kind": "payout"}');
  perform public.casino_apply(u, 'blackjack', -1000, '{"table": 902, "hand": 2, "kind": "bet"}');
  perform public.casino_apply(u, 'blackjack', 2000, '{"table": 902, "hand": 2, "kind": "payout"}');
  perform public.casino_apply(u, 'slots', -100, '{"bet": 100}');
  perform public.casino_apply(u, 'slots', 2500, '{"bet": 100, "win": "Three Trophies"}');
end $$;
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000009');
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.casino_feed()) x
  where x->>'game' = 'race' and (x->>'delta')::bigint = 5000), 'race refund not on the feed');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.casino_feed()) x
  where x->>'game' = 'race' and (x->>'delta')::bigint = 1500), 'race win on the feed');
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.casino_feed()) x
  where x->>'game' = 'race' and (x->>'delta')::bigint = 1200), 'race partial return (less than staked) not on the feed');
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.casino_feed()) x
  where x->>'game' = 'blackjack' and (x->>'delta')::bigint = 3000), 'blackjack push not on the feed');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.casino_feed()) x
  where x->>'game' = 'blackjack' and (x->>'delta')::bigint = 2000), 'blackjack win on the feed');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.casino_feed()) x
  where x->>'game' = 'slots' and (x->>'delta')::bigint = 2500), 'slots win on the feed');
do $$ begin perform public.casino_feed_net(null::public.casino_ledger); raise exception 'FAIL: client called casino_feed_net';
exception when insufficient_privilege then null; end $$;
reset role;

-- FIX 2026-12-10: casino_leave only stands you up from a real table game, so a
-- player can't stand up the hold'em bots of their solo table ('holdem_bot<n>'
-- seats are owned by that player) in the middle of a hand.
do $$ declare t bigint; begin
  insert into public.casino_tables (game, private, max_seats) values ('holdem', true, 6) returning id into t;
  insert into public.casino_seats (table_id, seat, game, user_id, name)
  values (t, 2, 'holdem_bot2', 'a0000000-0000-0000-0000-000000000009', 'Bot');
end $$;
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000009');
do $$ begin perform public.casino_leave('holdem_bot2'); raise exception 'FAIL: stood a bot up';
exception when raise_exception then if sqlerrm not like 'casino: no such table game%' then raise; end if; end $$;
do $$ begin perform public.casino_leave(null); raise exception 'FAIL: leave(null)';
exception when raise_exception then if sqlerrm not like 'casino: no such table game%' then raise; end if; end $$;
select pg_temp.check((public.casino_leave('race')->>'ok')::boolean, 'leave a game you are not seated at is ok');
reset role;
select pg_temp.check(exists (select 1 from public.casino_seats where game = 'holdem_bot2' and left_at is null), 'bot seat still live');
select 'core: all passed';
