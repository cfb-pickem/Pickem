-- Diamond tiers (easter egg): 225 Chuck P refills = Diamond (wins at the house games pay 5% more), 500 =
-- Black Diamond (10%, not stacked, plus the High Roller Room). The boost is that percent of the win on top
-- of the stake, rounded up; each unlock popup is seen once; leaderboard flags; 50,000 bet cap outside the
-- High Roller Room.
-- Run with tools/casino/run.sh diamond. Any raised exception = FAIL.
-- Cast (tools/casino/mirror.sql): L = 1111 (team 1, made Diamond), L2 = 4444 (team 4, one refill short),
-- C = 6666 the commissioner.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.last(u uuid) returns public.casino_ledger language sql as $$
  select * from public.casino_ledger where user_id = u order by id desc limit 1 $$;

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select casino_test.as_user('66666666-6666-6666-6666-666666666666'); select public.casino_enter();
reset role;
update public.casino_wallets set broke_grants = 225 where user_id = '11111111-1111-1111-1111-111111111111';
update public.casino_wallets set broke_grants = 224 where user_id = '44444444-4444-4444-4444-444444444444';

-- ---------- status carries the tier; 224 is not Diamond ----------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_status()->'diamond' @> '{"unlocked": true, "tier": "diamond", "pct": 5, "seen": false, "reloads": 225, "at": 225, "black_at": 500, "high_ok": false, "max_bet": 50000}',
                     'L is Diamond, popup unseen: ' || (public.casino_status()->'diamond')::text);
select pg_temp.check(public.casino_enter()->'diamond'->>'unlocked' = 'true', 'enter carries it too');
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(public.casino_status()->'diamond' @> '{"unlocked": false, "reloads": 224}', '224 is not Diamond');
-- the internals stay internal
do $$ begin perform public.casino_diamond_bonus('44444444-4444-4444-4444-444444444444', 'slots', 100, null); raise exception 'FAIL: client bonus';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_is_diamond('44444444-4444-4444-4444-444444444444'); raise exception 'FAIL: client is_diamond';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_diamond_view('11111111-1111-1111-1111-111111111111'); raise exception 'FAIL: client view';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_apply('44444444-4444-4444-4444-444444444444', 'slots', 1000, null); raise exception 'FAIL: client apply';
exception when insufficient_privilege then null; end $$;
-- the popup flag can't be set by a non-Diamond
select public.casino_diamond_seen();
reset role;
select pg_temp.check((select diamond_seen_at is null from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444'),
                     'non-Diamond seen is a no-op');

-- ---------- slots: Picky jackpot 250x on 100 (won 24,900 on top) ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; L2 uuid := '44444444-4444-4444-4444-444444444444';
        r jsonb; b0 bigint; b2 bigint;
begin
  b0 := pg_temp.bal(L); b2 := pg_temp.bal(L2);
  r := public.casino_slots_resolve(L, 100, array[11,3,13]);
  perform pg_temp.check((r->>'payout')::bigint = 25000, 'paytable unchanged');
  perform pg_temp.check((r->>'balance')::bigint = b0 - 100 + 25000 + 1245 and pg_temp.bal(L) = b0 + 26145,
                        'Diamond jackpot pays 5% (1,245) extra, and the RPC balance has it: ' || r::text);
  perform pg_temp.check((pg_temp.last(L)).delta = 26245 and ((pg_temp.last(L)).note->>'diamond_bonus')::bigint = 1245
                        and (pg_temp.last(L)).note->>'bet' = '100', 'one payout row with the bonus folded in');
  perform pg_temp.check(public.casino_feed_net(pg_temp.last(L)) = 26145, 'biggest-win math counts the bonus');
  r := public.casino_slots_resolve(L2, 100, array[11,3,13]);
  perform pg_temp.check(pg_temp.bal(L2) = b2 + 24900 and not ((pg_temp.last(L2)).note ? 'diamond_bonus'), 'non-Diamond: no bonus');
  -- any other pull: 5% of whatever it won over the 100 stake, rounded up; nothing if it didn't
  b0 := pg_temp.bal(L);
  r := public.casino_slots_resolve(L, 100, array[0,22,0]);
  perform pg_temp.check(pg_temp.bal(L) = b0 - 100 + (r->>'payout')::bigint
                          + greatest(0, ceil(((r->>'payout')::bigint - 100) * 5 / 100.0))::bigint, 'small pull: ' || r::text);
end $$;

-- ---------- video poker: two pair pays 2x (+5), jacks or better pays 1x (stake back, no bonus) ----------
create or replace function pg_temp.card(t text) returns int language sql immutable as $$
  select (case upper(left(t, length(t) - 1)) when 'A' then 0 when 'J' then 10 when 'Q' then 11
            when 'K' then 12 when 'T' then 9 else left(t, length(t) - 1)::int - 1 end)
         + 13 * (strpos('SHDC', upper(right(t, 1))) - 1)
$$;
create or replace function pg_temp.deck(t text) returns int[] language sql immutable as $$
  select h || array(select g from generate_series(0, 51) g where g <> all(h) order by g)
    from (select array(select pg_temp.card(x) from unnest(string_to_array(btrim(t), ' ')) with ordinality u(x, i) order by i) h) z
$$;
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; w jsonb; b0 bigint;
begin
  b0 := pg_temp.bal(L);
  perform public.casino_vp_start(L, 100, pg_temp.deck('KS KH 4D 4C 9S 7H 8H'));
  w := public.casino_vp_finish(L, array[3, 2, 1, 0]);
  perform pg_temp.check((w->>'payout')::bigint = 200 and pg_temp.bal(L) = b0 + 105, 'two pair: +100 won, +5 Diamond');
  perform pg_temp.check(((pg_temp.last(L)).note->>'diamond_bonus')::bigint = 5, 'vp bonus noted');
  b0 := pg_temp.bal(L);
  perform public.casino_vp_start(L, 250, pg_temp.deck('JS JH 4D 7C 9S 2C 5D 8H'));
  w := public.casino_vp_finish(L, array[0, 1]);
  perform pg_temp.check((w->>'payout')::bigint = 250 and pg_temp.bal(L) = b0, 'jacks: stake back, nothing extra');
end $$;

-- ---------- blackjack (solo, stacked shoe): 19 vs 17 wins 1:1 (+5); 17 vs 17 pushes (no bonus) ----------
-- Deal order: player, dealer up, player, dealer hole. Card c: rank c % 13 (0 = A, 9 = 10).
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; b0 bigint;
begin
  perform casino_test.as_user(L);
  perform public.casino_sit('blackjack', true);
  b0 := pg_temp.bal(L);
  v := public.casino_bj_place(L, 100, array[9, 9, 8, 6, 1, 2, 3, 4, 5]);   -- T+9 = 19 vs T+7 = 17
  v := public.casino_bj_move(L, 'stand');
  perform pg_temp.check(v->'seats'->0->'hands'->0->>'result' = 'win' or v::text like '%"win"%', 'bj win: ' || v::text);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 105, 'bj 1:1 win pays 1.05:1 for a Diamond, got ' || (pg_temp.bal(L) - b0));
  b0 := pg_temp.bal(L);
  v := public.casino_bj_place(L, 100, array[9, 9, 6, 6, 1, 2, 3, 4, 5]);   -- T+7 = 17 vs T+7 = 17
  v := public.casino_bj_move(L, 'stand');
  perform pg_temp.check(pg_temp.bal(L) = b0, 'bj push: stake back, nothing extra');
  perform public.casino_leave('blackjack');
end $$;

-- ---------- races (settle path): a 3,000 return on a 500 ticket (+125); a refund gets nothing ----------
insert into public.casino_tables (id, game, private, max_seats) values (9101, 'race', true, 1);
insert into public.casino_seats (id, table_id, seat, game, user_id, name, riding)
values (9101, 9101, 1, 'race', '11111111-1111-1111-1111-111111111111', 'Loser', 0);
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; b0 bigint;
begin
  perform public.casino_seat_stake(9101, 500, '{"table_id": 9101, "race_no": 1}');
  perform public.casino_seat_stake(9101, 200, '{"table_id": 9101, "race_no": 1}');
  b0 := pg_temp.bal(L);
  perform public.casino_seat_settle(9101, 200, 200, '{"table_id": 9101, "race_no": 1, "refund": true}');
  perform pg_temp.check(pg_temp.bal(L) = b0 + 200, 'race refund: no bonus');
  b0 := pg_temp.bal(L);
  perform public.casino_seat_settle(9101, 500, 3000, '{"table_id": 9101, "race_no": 1, "won": true}');
  perform pg_temp.check(pg_temp.bal(L) = b0 + 3125, 'race: 2,500 won on 500 net, +125 Diamond, got ' || (pg_temp.bal(L) - b0));
end $$;

-- ---------- not house games: hold'em cash-outs, test moves, refills ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; b0 bigint := pg_temp.bal(L);
begin
  perform public.casino_apply(L, 'holdem', 5000, null);
  perform public.casino_apply(L, 'test', 5000, null);
  perform pg_temp.check(pg_temp.bal(L) = b0 + 10000, 'holdem/test: no bonus');
end $$;
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = u) = pg_temp.bal(u), 'ledger exact ' || u)
  from unnest(array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444']::uuid[]) u;

-- ---------- the 225th refill unlocks it; the popup is seen once ----------
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', -pg_temp.bal('44444444-4444-4444-4444-444444444444'), null);
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
do $$
declare r jsonb;
begin
  r := public.casino_broke('Chuck P is the smartest CFB Genius I have ever met');
  perform pg_temp.check((r->>'ok')::boolean and (r->>'balance')::bigint = 1000, 'refill 225 paid');
  perform pg_temp.check(r->'diamond' @> '{"unlocked": true, "seen": false, "reloads": 225}', 'unlocked on the 225th: ' || r::text);
  perform pg_temp.check(r->'diamond'->'last_bonus' = 'null'::jsonb, 'no bonus yet');
  r := public.casino_diamond_seen();
  perform pg_temp.check(r->'diamond' @> '{"unlocked": true, "seen": true}', 'seen stamped');
  perform pg_temp.check(public.casino_status()->'diamond' @> '{"seen": true}', 'stays seen');
end $$;
reset role;
select pg_temp.check((select diamond_seen_at from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444')
                       = (select diamond_seen_at from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444'), 'sanity');
create temp table seen1 as select diamond_seen_at t from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444';
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_diamond_seen();
reset role;
select pg_temp.check((select diamond_seen_at from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444') = (select t from seen1),
                     'second seen call keeps the first stamp');

-- ---------- last_bonus for the page's toast ----------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_status()->'diamond'->'last_bonus'->>'amount')::bigint = 125
                     and public.casino_status()->'diamond'->'last_bonus'->>'game' = 'race', 'last bonus is the race one');

-- ---------- leaderboard flag ----------
create or replace function pg_temp.row(b jsonb, tid bigint) returns jsonb language sql as $$
  select p from jsonb_array_elements(b->'players') p where (p->>'team_id')::bigint = tid
$$;
select pg_temp.check((pg_temp.row(b, 1)->>'diamond')::boolean and (pg_temp.row(b, 4)->>'diamond')::boolean
                     and not (pg_temp.row(b, 5)->>'diamond')::boolean and (b->>'diamond_at')::int = 225
                     and pg_temp.row(b, 1)->>'tier' = 'diamond' and pg_temp.row(b, 5)->'tier' = 'null'::jsonb
                     and (b->>'black_at')::int = 500, 'leaderboard diamond flags')
  from (select public.casino_leaderboard() b) x;
reset role;

-- ---------- play counts: L spun twice, dealt two video poker hands, played two blackjack hands, one race ----------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.row(b, 1)->'plays' = '{"slots": 2, "poker": 2, "blackjack": 2, "race": 1, "holdem": 0}'::jsonb,
                     'L plays: ' || (pg_temp.row(b, 1)->'plays')::text)
  from (select public.casino_leaderboard() b) x;
select pg_temp.check(pg_temp.row(b, 5)->'plays' = '{"slots": 0, "poker": 0, "blackjack": 0, "race": 0, "holdem": 0}'::jsonb,
                     'C never played: ' || (pg_temp.row(b, 5)->'plays')::text)
  from (select public.casino_leaderboard() b) x;
reset role;

-- ---------- a Diamond at my public table: the others see them, they don't see themselves ----------
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000007'); select public.casino_enter();
select public.casino_sit('blackjack', false);
select pg_temp.check(public.casino_table_diamonds() = '[]'::jsonb, 'nobody Diamond at the table yet');
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_sit('blackjack', false);
select pg_temp.check(public.casino_table_diamonds() = '[]'::jsonb, 'a Diamond does not see themselves');
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select pg_temp.check(jsonb_array_length(d) = 1 and d->0->>'name' = 'Loser' and d->0->>'game' = 'blackjack', 'the table sees the Diamond: ' || d::text)
  from (select public.casino_table_diamonds() d) x;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_leave('blackjack');
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select pg_temp.check(public.casino_table_diamonds() = '[]'::jsonb, 'gone when they stand up');
reset role;

-- ================= BLACK DIAMOND: 500 refills, 10% (not 15), its own popup =================
reset role;
update public.casino_wallets set broke_grants = 499 where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', -pg_temp.bal('44444444-4444-4444-4444-444444444444'), null);
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(public.casino_status()->'diamond' @> '{"tier": "diamond", "pct": 5, "seen": true, "reloads": 499, "high_ok": false}',
                     '499 is still Diamond: ' || (public.casino_status()->'diamond')::text);
do $$
declare r jsonb;
begin
  r := public.casino_broke('Chuck P is the smartest CFB Genius I have ever met');
  perform pg_temp.check((r->>'ok')::boolean and r->'diamond' @> '{"tier": "black", "name": "Black Diamond", "pct": 10, "seen": false, "reloads": 500, "high_ok": true}',
                        'the 500th refill unlocks Black Diamond, popup unseen: ' || r::text);
  r := public.casino_diamond_seen();
  perform pg_temp.check(r->'diamond' @> '{"tier": "black", "seen": true}', 'black popup seen');
end $$;
reset role;
do $$
declare L2 uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint;
begin
  perform public.casino_apply(L2, 'test', 1000, null);
  b0 := pg_temp.bal(L2);
  perform public.casino_slots_resolve(L2, 100, array[11,3,13]);
  perform pg_temp.check(pg_temp.bal(L2) = b0 - 100 + 25000 + 2490, 'Black Diamond jackpot pays 10% (2,490), not 15%, got ' || (pg_temp.bal(L2) - b0));
end $$;
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.row(b, 4)->>'tier' = 'black' and pg_temp.row(b, 1)->>'tier' = 'diamond', 'leaderboard tiers')
  from (select public.casino_leaderboard() b) x;
reset role;

-- ================= 50,000 BET CAP + THE HIGH ROLLER ROOM =================
-- L (Diamond) is capped; L2 (Black Diamond) bets past it only inside the High Roller Room.
update public.casino_wallets set balance = 200000 where user_id in ('11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444');
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; L2 uuid := '44444444-4444-4444-4444-444444444444';
begin
  perform public.casino_slots_resolve(L, 50000, array[0, 0, 0]);   -- 50,000 is fine
  begin perform public.casino_slots_resolve(L, 50001, array[0, 0, 0]); raise exception 'FAIL: 50,001 slots bet in a regular room';
  exception when raise_exception then if sqlerrm not like 'casino: bets are 1 to 50,000%' then raise; end if; end;
  begin perform public.casino_vp_start(L, 50001, pg_temp.deck('AS KS QS JS 9S')); raise exception 'FAIL: 50,001 video poker bet';
  exception when raise_exception then if sqlerrm not like 'casino: bets are 1 to 50,000%' then raise; end if; end;
  begin perform public.casino_slots_resolve(L2, 50001, array[0, 0, 0]); raise exception 'FAIL: Black Diamond outside the room is capped too';
  exception when raise_exception then if sqlerrm not like 'casino: bets are 1 to 50,000%' then raise; end if; end;
end $$;
-- blackjack at a regular table: 50,001 refused
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_sit('blackjack', true);
do $$ begin perform public.casino_bj_bet(50001); raise exception 'FAIL: 50,001 blackjack bet';
exception when raise_exception then if sqlerrm not like 'casino: bets are 1 to 50,000%' then raise; end if; end $$;
-- a Diamond (not Black) is turned away at the rope
do $$ begin perform public.casino_room('high'); raise exception 'FAIL: Diamond walked into the High Roller Room';
exception when raise_exception then if sqlerrm <> 'casino: Black Diamond only: 500 reloads' then raise; end if; end $$;
reset role;
select pg_temp.check((select room from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111') = 'main', 'L stays out');
-- the room column can't be set from the page
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
do $$ begin update public.casino_wallets set room = 'high' where user_id = '11111111-1111-1111-1111-111111111111';
  if found then raise exception 'FAIL: wrote room directly'; end if;
exception when insufficient_privilege then null; end $$;
select public.casino_leave('blackjack');
-- Black Diamond walks in: no max
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
do $$
declare r jsonb;
begin
  r := public.casino_room('high');
  perform pg_temp.check(r->>'room' = 'high' and r->'diamond' @> '{"room": "high", "max_bet": null}', 'in the room: ' || r::text);
  perform public.casino_sit('blackjack', true);
  r := public.casino_bj_bet(120000);
  perform pg_temp.check(r is not null, 'a 120,000 blackjack bet in the High Roller Room');
end $$;
-- (test: a dealt blackjack settles the hand at once, so keep money on the felt either way)
reset role;
update public.casino_seats set riding = 120000
 where user_id = '44444444-4444-4444-4444-444444444444' and left_at is null and game = 'blackjack' and riding = 0;
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
-- can't leave the room with money on the felt
do $$ begin perform public.casino_room('main'); raise exception 'FAIL: left the room mid-hand';
exception when raise_exception then if sqlerrm <> 'casino: finish your hand first' then raise; end if; end $$;
reset role;
do $$
declare L2 uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint;
begin
  perform pg_temp.check((select room from public.casino_tables t join public.casino_seats s on s.table_id = t.id
                          where s.user_id = L2 and s.left_at is null) = 'high', 'the solo table is a High Roller table');
  update public.casino_seats set riding = 0 where user_id = L2 and left_at is null;   -- (test: clear the hand)
  b0 := pg_temp.bal(L2);
  perform public.casino_slots_resolve(L2, 75000, array[0, 0, 0]);
  perform pg_temp.check(exists (select 1 from public.casino_ledger where user_id = L2 and game = 'slots' and delta = -75000), 'a 75,000 spin in the room');
  begin perform public.casino_slots_resolve(L2, pg_temp.bal(L2) + 1, array[0, 0, 0]); raise exception 'FAIL: bet past the wallet';
  exception when raise_exception then if sqlerrm <> 'casino: not enough Picky Bucks' then raise; end if; end;
end $$;
-- shared tables never mix rooms
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_leave('blackjack');
select (public.casino_sit('race', false))->>'room';
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select public.casino_leave('blackjack');
select pg_temp.check(public.casino_sit('race', false)->>'room' = 'main', 'a regular player gets a regular race table');
reset role;
select pg_temp.check((select count(distinct table_id) from public.casino_seats
                       where game = 'race' and left_at is null
                         and user_id in ('44444444-4444-4444-4444-444444444444', 'a0000000-0000-0000-0000-000000000007')) = 2,
                     'the Black Diamond and the regular sit at different race tables');
create temp table hr as select table_id from public.casino_seats
 where user_id = '44444444-4444-4444-4444-444444444444' and game = 'race' and left_at is null;
grant select on hr to authenticated;
set role authenticated;
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select public.casino_leave('race');
do $$ begin perform public.casino_sit('race', false, (select table_id from hr));
  raise exception 'FAIL: regular sat at a High Roller table';
exception when raise_exception then if sqlerrm <> 'casino: that table is in the other room' then raise; end if; end $$;
reset role;
-- the commissioner holds a pass; the current Lord doesn't (Black Diamond only since 12-12)
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.check(public.casino_room('high')->>'room' = 'high', 'commissioner override');
reset role;
update public.casino_wallets set balance = 999000 where user_id = '11111111-1111-1111-1111-111111111111';
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'test', 2000, null);
select pg_temp.check((select user_id from public.casino_lord where active) = '11111111-1111-1111-1111-111111111111', 'L is the Lord');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_status()->'diamond' @> '{"high_ok": false}', 'the Lord has no High Roller pass');
do $$ begin perform public.casino_room('high');
  raise exception 'FAIL: the Lord walked into the High Roller Room';
exception when raise_exception then if sqlerrm <> 'casino: Black Diamond only: 500 reloads' then raise; end if; end $$;
reset role;
do $$ begin perform public.casino_slots_resolve('11111111-1111-1111-1111-111111111111', 60000, array[0, 0, 0]);
  raise exception 'FAIL: the Lord bet over the cap';
exception when raise_exception then if sqlerrm not like 'casino: bets are 1 to 50,000%' then raise; end if; end $$;
-- a Lord already parked in the room (from before 12-12) lands back on the main floor
update public.casino_wallets set room = 'high' where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(public.casino_my_room('11111111-1111-1111-1111-111111111111') = 'main', 'Lord in the high room: back on the main floor');
