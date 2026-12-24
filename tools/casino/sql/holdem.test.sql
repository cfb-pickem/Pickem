-- Picky's Losers Casino: multiplayer Texas Hold'em.
-- Evaluator vectors (shared with tools/casino/holdem.test.mjs), stacked-deck hands
-- driven through the real RPCs as test users, side pots, split pots, timeouts,
-- money conservation, gates and privileges.
-- Run with tools/casino/run.sh holdem. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;

-- 'AS' / '10H' / 'TD' -> 0..51 (rank = c % 13 with A = 0, suit = c / 13 in S H D C order).
create or replace function pg_temp.card(t text) returns int language sql immutable as $$
  select (case upper(left(t, length(t) - 1)) when 'A' then 0 when 'J' then 10 when 'Q' then 11
            when 'K' then 12 when 'T' then 9 else left(t, length(t) - 1)::int - 1 end)
         + 13 * (strpos('SHDC', upper(right(t, 1))) - 1)
$$;
create or replace function pg_temp.hand(t text) returns int[] language sql immutable as $$
  select array(select pg_temp.card(x) from unnest(string_to_array(btrim(t), ' ')) with ordinality u(x, i) order by i)
$$;
select pg_temp.check(pg_temp.hand('AS 10H TD KC') = array[0, 22, 35, 51], 'card parser');

-- ---------------------------------------------------------------------------
-- Evaluator. holdem.test.mjs parses these rows and expects holdemLogic.rank7 to
-- give the same scores, so keep the ('name', 'cards', category, score) shape.
-- ---------------------------------------------------------------------------
create temp table vectors (name text, cards text, cat int, score bigint);
insert into vectors values
  ('royal flush', 'AS KS QS JS TS 2D 3C', 8, 6783750),
  ('straight flush 9 high', '5H 6H 7H 8H 9H KD KC', 8, 6530625),
  ('steel wheel', 'AC 2C 3C 4C 5C KD KH', 8, 6328125),
  ('quad aces seven kicker', 'AS AH AD AC 7S 7D 2C', 7, 6048000),
  ('quad nines king kicker', '9S 9H 9D 9C KS 2D 3C', 7, 5815125),
  ('two trips full house', 'KS KH KD 3C 3S 3D 2H', 6, 5224500),
  ('trips and two pairs full house', 'QS QH QD 4C 4S 9D 9H', 6, 5194125),
  ('six card flush', '2D 7D 9D JD KD 4D AC', 5, 4494259),
  ('flush over straight', '4H 5H 6S 7H 8H KH 2C', 5, 4483654),
  ('broadway', 'TS JH QD KC AS 2D 3H', 4, 3746250),
  ('wheel', 'AS 2H 3D 4C 5S 9D KH', 4, 3290625),
  ('six high over wheel', 'AS 2H 3D 4C 5S 6D KH', 4, 3341250),
  ('trips', '7S 7H 7D KC 2S 9D 4H', 3, 2678400),
  ('three pairs', 'AS AH KD KC QS QD 2H', 2, 2274075),
  ('two pair kicker', 'JS JH 4D 4C 9S 2D 3H', 2, 2091150),
  ('pair', 'TS TH AD 8C 4S 3D 2H', 1, 1314735),
  ('high card', 'AS JH 9D 7C 5S 3D 2H', 0, 748010),
  ('five card royal', 'AS KS QS JS TS', 8, 6783750),
  ('six card straight', '2S 3H 4D 5C 6S 9D', 4, 3341250);

-- Showdowns on a shared board: ('name', 'hole a', 'hole b', 'board', sign of a vs b).
create temp table showdowns (name text, a text, b text, board text, want int);
insert into showdowns values
  ('kicker decides', 'AH KD', 'AC QH', 'AS 9C 7S 4D 2H', 1),
  ('board plays split', '2S 3D', '4S 5D', 'TC JD QH KS AC', 0),
  ('two pair on board kicker', 'AH 3C', 'QH 3D', 'KS KH 7D 7C 2S', 1),
  ('counterfeited pair splits', '2H 2D', '3H 4D', 'KS KH 7D 7C QS', 0),
  ('wheel loses to six high', 'AS 5H', '5D 6C', '2S 3H 4D 9C KS', -1),
  ('ace flush over king flush', 'AH 4H', 'KH QH', '2H 7H 9H JD 3C', 1),
  ('full house trips rank', 'QD 2C', '4H 9D', 'QS QH 4D 4C 9S', 1),
  ('quads on board kicker', 'AH 3D', 'KH QD', '9S 9H 9D 9C 2S', 1),
  ('quads and ace on board split', 'KH QD', '2C 3C', '9S 9H 9D 9C AS', 0),
  ('straight flush over quads', '9H 2C', '8S 8C', '5H 6H 7H 8H 8D', 1),
  ('fifth kicker', '5H 3D', '4H 3C', 'AS JH 9D 7C 2S', 1),
  ('sixth card does not play', '3H 2D', '4H 2C', 'AS JH 9D 7C 5S', 0);

do $$ declare v record; s bigint; begin
  for v in select * from vectors loop
    s := public.casino_holdem_rank7(pg_temp.hand(v.cards));
    if s <> v.score then raise exception 'FAIL: rank7 % = % want %', v.name, s, v.score; end if;
    if s / 759375 <> v.cat then raise exception 'FAIL: category %', v.name; end if;
  end loop;
  for v in select * from showdowns loop
    s := sign(public.casino_holdem_rank7(pg_temp.hand(v.a || ' ' || v.board))
            - public.casino_holdem_rank7(pg_temp.hand(v.b || ' ' || v.board)));
    if s <> v.want then raise exception 'FAIL: showdown % gave %', v.name, s; end if;
  end loop;
end $$;
select pg_temp.check(public.casino_holdem_hand_name(6783750) = 'Royal Flush', 'royal name');
select pg_temp.check(public.casino_holdem_hand_name(6530625) = 'Straight Flush', 'sf name');
select pg_temp.check(public.casino_holdem_hand_name(2091150) = 'Two Pair', 'two pair name');
select pg_temp.check(public.casino_holdem_hand_name(748010) = 'High Card', 'high card name');

-- ---------------------------------------------------------------------------
-- Helpers: users by number (1 = L 1111.., 2 = P 2222.., 4 = L2 4444.., 7..12 =
-- a000..07..0c), RPCs as that user with role authenticated, stacked decks.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$
  select case n when 1 then '11111111-1111-1111-1111-111111111111'::uuid
                when 2 then '22222222-2222-2222-2222-222222222222'::uuid
                when 4 then '44444444-4444-4444-4444-444444444444'::uuid
                else ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid end
$$;
create or replace function pg_temp.rpc(n int, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform set_config('request.jwt.claim.sub', pg_temp.u(n)::text, true);
  perform set_config('role', 'authenticated', true);
  execute 'select to_jsonb(' || call || ')' into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
-- The error text of an RPC (null when it worked).
create or replace function pg_temp.err(n int, call text) returns text language plpgsql as $$
begin
  perform pg_temp.rpc(n, call);
  return null;
exception when others then
  return sqlerrm;
end $$;
create or replace function pg_temp.st(n int) returns jsonb language sql as $$
  select pg_temp.rpc(n, 'public.casino_holdem_state()') $$;
create or replace function pg_temp.act(n int, a text, amt bigint default null) returns jsonb language sql as $$
  select pg_temp.rpc(n, format('public.casino_holdem_act(%L, %s)', a, coalesce(amt::text, 'null'))) $$;
create or replace function pg_temp.buy(n int, amt bigint) returns jsonb language sql as $$
  select pg_temp.rpc(n, format('public.casino_holdem_buyin(%s)', amt)) $$;
create or replace function pg_temp.stand(n int) returns jsonb language sql as $$
  select pg_temp.rpc(n, 'public.casino_holdem_stand()') $$;
create or replace function pg_temp.seat(v jsonb, s int) returns jsonb language sql immutable as $$
  select x from jsonb_array_elements(v->'seats') x where (x->>'seat')::int = s $$;
create or replace function pg_temp.wallet(n int) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = pg_temp.u(n) $$;
create or replace function pg_temp.riding(n int) returns bigint language sql as $$
  select coalesce((select riding from public.casino_seats where user_id = pg_temp.u(n) and game = 'holdem' and left_at is null), 0) $$;
create or replace function pg_temp.riding_sum(t bigint) returns bigint language sql as $$
  select coalesce(sum(riding), 0) from public.casino_seats where table_id = t $$;
create or replace function pg_temp.tbl(n int) returns bigint language sql as $$
  select table_id from public.casino_seats where user_id = pg_temp.u(n) and game = 'holdem' and left_at is null $$;
-- A deck that deals these hole cards (listed in deal order: seats from the left
-- of the button) and this board, with unused cards as the burns.
create or replace function pg_temp.mkdeck(holes text[], board text) returns int[] language plpgsql as $$
declare h int[] := '{}'; p1 int[] := '{}'; p2 int[] := '{}'; b int[] := pg_temp.hand(board); burns int[]; x text;
begin
  foreach x in array holes loop
    p1 := p1 || (pg_temp.hand(x))[1]; p2 := p2 || (pg_temp.hand(x))[2];
  end loop;
  h := p1 || p2;
  burns := array(select c from generate_series(0, 51) c where c <> all(h || b) order by c limit 3);
  return h || burns[1] || b[1:3] || burns[2] || b[4] || burns[3] || b[5];
end $$;
create temp table ids (k text primary key, v bigint);

-- ---------------------------------------------------------------------------
-- Gates and privileges.
-- ---------------------------------------------------------------------------
select pg_temp.check(pg_temp.err(3, 'public.casino_holdem_state()') like 'casino: league members only%', 'no-team user refused');
select pg_temp.check(pg_temp.err(3, 'public.casino_holdem_buyin(500)') like 'casino: league members only%', 'no-team user buyin refused');
do $$ declare n int; begin
  foreach n in array array[1, 4, 7, 8, 9, 10, 11, 12] loop perform pg_temp.rpc(n, 'public.casino_enter()'); end loop;
end $$;
select pg_temp.check(pg_temp.st(1) = jsonb_build_object('table', null, 'balance', 10000), 'not seated: table null');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_buyin(500)') like 'casino: sit down%', 'buyin before sitting');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_start_hand(1, ''{}''::int[])') like 'permission denied%', 'client start_hand');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_tick(1)') like 'permission denied%', 'client tick');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_rank7(''{1,2,3,4,5}''::int[])') like 'permission denied%', 'client rank7');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_view(1, auth.uid())') like 'permission denied%', 'client view');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_finish(1, true)') like 'permission denied%', 'client finish');
select pg_temp.check(pg_temp.err(1, '(select count(*) from public.casino_holdem_players)') like 'permission denied%', 'client reads players');
select pg_temp.check(pg_temp.err(1, '(select count(*) from public.casino_holdem_nl_players)') like 'permission denied%', 'client reads nl players');
select pg_temp.check(pg_temp.err(1, '(select count(*) from public.casino_holdem_tables)') like 'permission denied%', 'client reads holdem tables');
select pg_temp.check(pg_temp.err(1, '(select count(*) from public.casino_tables)') like 'permission denied%', 'client reads tables');
set role anon;
do $$ begin perform public.casino_holdem_state(); raise exception 'FAIL: anon state';
exception when insufficient_privilege then null; end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Seating: six at table one, the seventh player (L) gets table two, L2 joins him.
-- ---------------------------------------------------------------------------
do $$ declare n int; r jsonb; t1 bigint; begin
  for n in 7..12 loop
    r := pg_temp.rpc(n, 'public.casino_sit(''holdem'')');
    if t1 is null then t1 := (r->>'table_id')::bigint; end if;
    perform pg_temp.check((r->>'table_id')::bigint = t1 and (r->>'seat')::int = n - 6, 'six at table one: ' || r::text);
  end loop;
  r := pg_temp.rpc(1, 'public.casino_sit(''holdem'')');
  perform pg_temp.check((r->>'table_id')::bigint <> t1 and (r->>'seat')::int = 1, '7th player new table');
  insert into ids values ('t1', t1), ('t2', (r->>'table_id')::bigint);
  r := pg_temp.rpc(4, 'public.casino_sit(''holdem'')');
  perform pg_temp.check((r->>'table_id')::bigint = (select v from ids where k = 't2') and (r->>'seat')::int = 2, 'L2 joins table two');
end $$;
select pg_temp.check(pg_temp.err(1, 'public.casino_sit(''holdem'', false, ' || (select v from ids where k = 't1') || ')') like 'casino: %', 'cannot hop to a full table');
-- Pause both tables between hands (as postgres) so buy-ins don't set off a
-- shuffled hand before the stacked ones below.
create or replace function pg_temp.hold(t text) returns void language sql as $$
  update public.casino_tables set phase = 'showdown', phase_at = now() + interval '1 hour' where id = (select v from ids where k = t) $$;
select pg_temp.hold('t1'), pg_temp.hold('t2');

-- ---------------------------------------------------------------------------
-- Buy-ins: range, wallet.
-- ---------------------------------------------------------------------------
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_buyin(300)') like 'casino: the buy-in is at least 400%', 'buyin under 400');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_buyin(10001)') like 'casino: you can have 400 to 10,000%', 'buyin over 10,000');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_buyin(0)') like 'casino: you can have%', 'buyin zero');
select public.casino_apply(pg_temp.u(4), 'test', -9000, null);
select pg_temp.check(pg_temp.err(4, 'public.casino_holdem_buyin(2000)') like 'casino: not enough Picky Bucks%', 'buyin over the wallet refused');
select pg_temp.check(pg_temp.riding(4) = 0 and pg_temp.wallet(4) = 1000, 'refused buyin moved nothing');
select public.casino_apply(pg_temp.u(4), 'test', 9000, null);
select pg_temp.check((pg_temp.buy(1, 2000)->'me'->>'stack')::bigint = 2000, 'L bought 2000');
select pg_temp.check((pg_temp.buy(4, 1500)->>'balance')::bigint = 8500, 'L2 bought 1500');
select pg_temp.check((pg_temp.buy(4, 500)->'me'->>'stack')::bigint = 2000, 'L2 topped up to 2000');
select pg_temp.check(pg_temp.err(4, 'public.casino_holdem_buyin(8001)') like 'casino: you can have%', 'top up past 10,000');
select pg_temp.check(pg_temp.wallet(1) = 8000 and pg_temp.riding(1) = 2000, 'wallet -> riding');

-- ---------------------------------------------------------------------------
-- Heads-up hand to showdown at table two. Button seat 1 posts the small blind
-- and acts first preflop; seat 2 (big blind) acts first after the flop.
-- Deal order from the left of the button: seat 2, seat 1.
-- ---------------------------------------------------------------------------
select public.casino_holdem_start_hand((select v from ids where k = 't2'),
  pg_temp.mkdeck(array['KS KH', 'AS AH'], '2C 7D 9S JC 3H'));
do $$ declare v jsonb; w jsonb; begin
  v := pg_temp.st(4);
  perform pg_temp.check(v->>'phase' = 'preflop' and (v->>'hand_no')::int = 1 and (v->>'button')::int = 1, 'hand 1 preflop: ' || v::text);
  perform pg_temp.check(pg_temp.seat(v, 1)->'cards' = 'null'::jsonb, 'L2 cannot see L hole cards');
  perform pg_temp.check(pg_temp.seat(v, 2)->'cards' = to_jsonb(pg_temp.hand('KS KH')), 'L2 sees own cards');
  perform pg_temp.check(v::text not like '%deck%', 'view has no deck');
  perform pg_temp.check((v->>'to_act')::int = 1 and v->'turn_ends_at' <> 'null'::jsonb, 'button to act');
  perform pg_temp.check((pg_temp.seat(v, 1)->>'bet')::int = 10 and (pg_temp.seat(v, 2)->>'bet')::int = 20, 'blinds posted');
  perform pg_temp.check((v->'me'->'can'->>'call')::boolean = false, 'not my turn: no actions');
  w := pg_temp.st(1);
  perform pg_temp.check(pg_temp.seat(w, 1)->'cards' = to_jsonb(pg_temp.hand('AS AH')) and pg_temp.seat(w, 2)->'cards' = 'null'::jsonb, 'L sees only own cards');
  perform pg_temp.check(w->'me'->'can' = '{"fold":true,"check":false,"call":true,"call_amount":10,"bet":false,"raise":true,"min":40,"max":2000}'::jsonb,
    'legal actions for the small blind: ' || (w->'me'->'can')::text);
end $$;
select pg_temp.check(pg_temp.err(4, 'public.casino_holdem_act(''call'')') like 'casino: not your turn%', 'out of turn refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_act(''check'')') like 'casino: it''s 10 to call%', 'check facing a bet refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_act(''raise'', 30)') like 'casino: the minimum is 40%', 'raise under the minimum refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_act(''raise'', 2001)') like 'casino: you only have%', 'raise past the stack refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_act(''dance'')') like 'casino: no such move%', 'bad action refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_buyin(500)') like 'casino: top up between hands%', 'top up mid-hand refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_leave(''holdem'')') like 'casino: finish your hand first%', 'core leave refused while riding');
do $$ declare v jsonb; begin
  v := pg_temp.act(1, 'raise', 100);
  perform pg_temp.check((v->>'to_act')::int = 2 and (v->>'cur_bet')::int = 100 and (v->>'min_raise')::int = 80, 'raise to 100');
  v := pg_temp.act(4, 'call');
  perform pg_temp.check(v->>'phase' = 'flop' and jsonb_array_length(v->'board') = 3 and (v->>'to_act')::int = 2, 'flop, big blind first: ' || v::text);
  perform pg_temp.check(v->'pots' = '[{"amount":200,"eligible":[1,2]}]'::jsonb and (v->>'pot_total')::int = 200, 'pot 200');
  perform pg_temp.check(v->'board' = to_jsonb(pg_temp.hand('2C 7D 9S')), 'flop cards from the stacked deck');
  v := pg_temp.act(4, 'check');
  v := pg_temp.act(1, 'bet', 200);
  perform pg_temp.check((pg_temp.seat(v, 1)->>'stack')::int = 1700 and (pg_temp.seat(v, 1)->>'bet')::int = 200, 'bet 200');
  v := pg_temp.act(4, 'call');
  perform pg_temp.check(v->>'phase' = 'turn', 'turn');
  v := pg_temp.act(4, 'check');
  v := pg_temp.act(1, 'check');
  perform pg_temp.check(v->>'phase' = 'river' and v->'board' = to_jsonb(pg_temp.hand('2C 7D 9S JC 3H')), 'river');
  v := pg_temp.act(4, 'check');
  v := pg_temp.act(1, 'check');
  perform pg_temp.check(v->>'phase' = 'showdown', 'showdown: ' || v::text);
  perform pg_temp.check(v->'last_hand'->'winners' = '[{"seat":1,"name":"Loser","amount":600,"hand_name":"Pair of Aces"}]'::jsonb,
    'L wins 600 with a pair: ' || (v->'last_hand')::text);
  v := pg_temp.st(4);
  perform pg_temp.check(pg_temp.seat(v, 1)->'cards' = to_jsonb(pg_temp.hand('AS AH')), 'showdown: L2 now sees L cards');
  perform pg_temp.check(pg_temp.seat(v, 2)->>'hand_name' = 'Pair of Kings' and (pg_temp.seat(v, 1)->>'won')::int = 600, 'showdown seat fields');
end $$;
select pg_temp.check(pg_temp.riding(1) = 2300 and pg_temp.riding(4) = 1700, 'ridings after the hand');
select pg_temp.check(pg_temp.riding_sum((select v from ids where k = 't2')) = 4000, 'riding conserved heads-up');
select pg_temp.check(pg_temp.wallet(1) + pg_temp.riding(1) + pg_temp.wallet(4) + pg_temp.riding(4) = 20000, 'wallet+riding conserved heads-up');
-- stand between hands: the whole stack back to the wallet, seat freed
select pg_temp.check((pg_temp.stand(1)->>'balance')::bigint = 10300, 'stand returns the stack');
select pg_temp.check(pg_temp.riding(1) = 0 and pg_temp.tbl(1) is null and (pg_temp.st(1)->'table') = 'null'::jsonb, 'L stood up');
select pg_temp.check((select count(*) from public.casino_ledger where user_id = pg_temp.u(1) and game = 'holdem') = 2, 'one buy-in + one cash out in the ledger');

-- ---------------------------------------------------------------------------
-- Six players at table one: raises, three all-ins of different sizes (two side
-- pots), a fold-and-stand mid-hand, exact money conservation.
-- Button 1, SB 2, BB 3; deal order 2 3 4 5 6 1. UTG = seat 4.
-- ---------------------------------------------------------------------------
select pg_temp.buy(7, 2000), pg_temp.buy(8, 2000), pg_temp.buy(9, 2000),
       pg_temp.buy(10, 400), pg_temp.buy(11, 900), pg_temp.buy(12, 1500);
select pg_temp.check(pg_temp.riding_sum((select v from ids where k = 't1')) = 8800, 'table one bought in');
select public.casino_holdem_start_hand((select v from ids where k = 't1'),
  pg_temp.mkdeck(array['5D 6D', 'AS AD', 'JH JC', '9S 9D', 'KS KD', '3S 3H'], '2C 7D 9H JS 4C'));
do $$ declare v jsonb; begin
  v := pg_temp.st(10);
  perform pg_temp.check((v->>'button')::int = 1 and (v->>'sb_seat')::int = 2 and (v->>'bb_seat')::int = 3 and (v->>'to_act')::int = 4, 'six-max positions');
  perform pg_temp.check((select count(*) from jsonb_array_elements(v->'seats') x where x->'cards' <> 'null'::jsonb) = 1, 'only my cards visible');
  v := pg_temp.act(10, 'allin');
  perform pg_temp.check((pg_temp.seat(v, 4)->>'allin')::boolean and (v->>'cur_bet')::int = 400 and (v->>'min_raise')::int = 380, 'seat 4 all in 400');
  v := pg_temp.act(11, 'raise', 900);
  perform pg_temp.check((pg_temp.seat(v, 5)->>'allin')::boolean and (v->>'min_raise')::int = 500, 'seat 5 raise all in 900');
  perform pg_temp.check(pg_temp.err(12, 'public.casino_holdem_act(''raise'', 1300)') like 'casino: the minimum is 1400%', 'min raise follows the last raise');
  v := pg_temp.act(12, 'allin');
  perform pg_temp.check((v->>'cur_bet')::int = 1500 and (v->>'to_act')::int = 1, 'seat 6 all in 1500');
  v := pg_temp.act(7, 'fold');
  v := pg_temp.act(8, 'fold');
  perform pg_temp.check((v->>'to_act')::int = 3 and (v->>'pot_total')::int = 2830, 'pot before the big blind acts: ' || v::text);
  perform pg_temp.check(pg_temp.seat(v, 4)->'cards' = 'null'::jsonb and pg_temp.seat(v, 6)->'cards' = 'null'::jsonb, 'others still hidden mid-hand');
  -- seat 2 folded: may stand and cash out while the hand plays on
  v := pg_temp.stand(8);
  perform pg_temp.check((v->>'cashed_out')::int = 1990 and (v->>'balance')::int = 9990, 'fold then stand mid-hand: ' || v::text);
  v := pg_temp.st(9);
  perform pg_temp.check(v->>'phase' = 'preflop' and pg_temp.seat(v, 2) is null and (v->>'to_act')::int = 3, 'hand goes on without seat 2');
  v := pg_temp.act(9, 'call');
  perform pg_temp.check(v->>'phase' = 'showdown' and jsonb_array_length(v->'board') = 5, 'board run out: ' || v::text);
  perform pg_temp.check(v->'last_hand'->'pots' = '[
      {"amount":1610,"eligible":[3,4,5,6],"winners":[4]},
      {"amount":1500,"eligible":[3,5,6],"winners":[5]},
      {"amount":1200,"eligible":[3,6],"winners":[3]}]'::jsonb, 'side pots: ' || (v->'last_hand'->'pots')::text);
  perform pg_temp.check(v->'last_hand'->'winners' = '[
      {"seat":4,"name":"Loser 10","amount":1610,"hand_name":"Three of a Kind, Jacks"},
      {"seat":5,"name":"Loser 11","amount":1500,"hand_name":"Three of a Kind, Nines"},
      {"seat":3,"name":"Loser 9","amount":1200,"hand_name":"Pair of Aces"}]'::jsonb, 'winners: ' || (v->'last_hand'->'winners')::text);
  perform pg_temp.check(pg_temp.seat(v, 6)->'cards' = to_jsonb(pg_temp.hand('KS KD')) and pg_temp.seat(v, 1)->'cards' = 'null'::jsonb,
    'showdown shows who reached it, never the folders');
end $$;
select pg_temp.check(pg_temp.riding(7) = 2000 and pg_temp.riding(9) = 1700 and pg_temp.riding(10) = 1610
                 and pg_temp.riding(11) = 1500 and pg_temp.riding(12) = 0 and pg_temp.riding(8) = 0, 'six-max ridings');
select pg_temp.check(pg_temp.riding_sum((select v from ids where k = 't1')) = 8800 - 1990, 'riding conserved six-max (minus the cash out)');
select pg_temp.check((select sum(pg_temp.wallet(n) + pg_temp.riding(n)) from generate_series(7, 12) n) = 60000, 'wallet+riding conserved six-max');
select pg_temp.check(pg_temp.wallet(8) = 9990 and pg_temp.wallet(10) + pg_temp.riding(10) = 11210, 'per-player totals');

-- ---------------------------------------------------------------------------
-- Split pot with an odd chip. Seats 1 3 4 5 have chips (6 busted, 2 left).
-- Button moves to 3, SB 4, BB 5; deal order 4 5 1 3. Broadway on the board.
-- ---------------------------------------------------------------------------
select public.casino_holdem_start_hand((select v from ids where k = 't1'),
  pg_temp.mkdeck(array['2S 3D', '4S 5D', '6S 7D', '8S 9D'], 'TC JD QH KS AC'));
do $$ declare v jsonb; begin
  v := pg_temp.st(7);
  perform pg_temp.check((v->>'button')::int = 3 and (v->>'sb_seat')::int = 4 and (v->>'bb_seat')::int = 5 and (v->>'to_act')::int = 1, 'button rotated: ' || v::text);
  perform pg_temp.check((pg_temp.seat(v, 6)->>'in_hand')::boolean = false, 'busted seat sits out');
  perform pg_temp.act(7, 'call'); perform pg_temp.act(9, 'call'); perform pg_temp.act(10, 'call');
  v := pg_temp.act(11, 'check');
  perform pg_temp.check(v->>'phase' = 'flop' and (v->>'to_act')::int = 4, 'flop, small blind first');
  perform pg_temp.act(10, 'bet', 25); perform pg_temp.act(11, 'call'); perform pg_temp.act(7, 'call');
  v := pg_temp.act(9, 'fold');
  perform pg_temp.check(v->>'phase' = 'turn', 'turn after the button folds');
  perform pg_temp.act(10, 'bet', 31); perform pg_temp.act(11, 'call');
  v := pg_temp.act(7, 'fold');
  perform pg_temp.check(v->>'phase' = 'river', 'river');
  perform pg_temp.act(10, 'check');
  v := pg_temp.act(11, 'check');
  perform pg_temp.check(v->'last_hand'->'pots' = '[{"amount":217,"eligible":[4,5],"winners":[4,5]}]'::jsonb, 'split pot 217: ' || (v->'last_hand')::text);
  perform pg_temp.check(v->'last_hand'->'winners' = '[
      {"seat":4,"name":"Loser 10","amount":109,"hand_name":"Straight, Ace high"},
      {"seat":5,"name":"Loser 11","amount":108,"hand_name":"Straight, Ace high"}]'::jsonb, 'odd chip to the first winner left of the button');
end $$;
select pg_temp.check(pg_temp.riding(10) = 1643 and pg_temp.riding(11) = 1532 and pg_temp.riding(7) = 1955 and pg_temp.riding(9) = 1680, 'split ridings');
select pg_temp.check(pg_temp.riding_sum((select v from ids where k = 't1')) = 6810, 'riding conserved split');

-- ---------------------------------------------------------------------------
-- Turn timer: expire the clock (as postgres), any poll ticks it. Facing a bet =
-- fold, nothing to call = check, two straight = sitting out (auto-acted at once).
-- Button 4, SB 5, BB 1; deal order 5 1 3 4; UTG = seat 3.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.expire() returns void language sql as $$
  update public.casino_tables set phase_at = now() - interval '1 second' where id = (select v from ids where k = 't1') $$;
select public.casino_holdem_start_hand((select v from ids where k = 't1'), '{}');
do $$ declare v jsonb; begin
  v := pg_temp.st(10);
  perform pg_temp.check((v->>'to_act')::int = 3 and (v->>'bb_seat')::int = 1, 'hand 3 positions: ' || v::text);
  v := pg_temp.st(10);
  perform pg_temp.check((v->>'to_act')::int = 3, 'clock not run out yet: nothing happens');
  perform pg_temp.expire();
  v := pg_temp.st(10);
  perform pg_temp.check((pg_temp.seat(v, 3)->>'folded')::boolean and pg_temp.seat(v, 3)->>'last_action' = 'Fold (time)'
                        and (v->>'to_act')::int = 4, 'timeout facing a bet folds: ' || v::text);
  perform pg_temp.check((v->>'turn_ends_at')::timestamptz > now() + interval '20 seconds', 'next player gets a fresh 25 s');
  perform pg_temp.act(10, 'call');
  perform pg_temp.expire();
  v := pg_temp.st(10);
  perform pg_temp.check((pg_temp.seat(v, 5)->>'folded')::boolean and (v->>'to_act')::int = 1, 'small blind times out: fold');
  perform pg_temp.expire();
  v := pg_temp.st(10);
  perform pg_temp.check(pg_temp.seat(v, 1)->>'last_action' is null and v->>'phase' = 'flop' and (v->>'to_act')::int = 1,
    'big blind timed out with nothing to call: checked, flop: ' || v::text);
  perform pg_temp.check((pg_temp.seat(v, 1)->>'sitting_out')::boolean = false, 'one timeout is not sitting out');
  perform pg_temp.expire();
  v := pg_temp.st(10);
  perform pg_temp.check(pg_temp.seat(v, 1)->>'last_action' = 'Check (time)' and (pg_temp.seat(v, 1)->>'sitting_out')::boolean
                        and (v->>'to_act')::int = 4, 'second straight timeout: sitting out: ' || v::text);
  v := pg_temp.act(10, 'check');
  v := pg_temp.st(10);   -- seat 1 is sitting out: auto-checked without waiting
  perform pg_temp.check(v->>'phase' = 'turn' and (v->>'to_act')::int = 4, 'sitting out auto-acts at once: ' || v::text);
  perform pg_temp.act(10, 'check');
  perform pg_temp.st(10);
  v := pg_temp.act(10, 'check');
  perform pg_temp.check(v->>'phase' = 'showdown', 'timeout hand finished: ' || v::text);
end $$;
select pg_temp.check(pg_temp.riding_sum((select v from ids where k = 't1')) = 6810, 'riding conserved through timeouts');
select pg_temp.check((select timeouts from public.casino_holdem_nl_players p join public.casino_seats s on s.id = p.seat_id
                       where s.user_id = pg_temp.u(9) and s.left_at is null) = 1, 'seat 3 has one timeout');
-- next hand skips the sitter-out; 'back' brings him back
select public.casino_holdem_start_hand((select v from ids where k = 't1'), '{}');
select pg_temp.check((pg_temp.seat(pg_temp.st(7), 1)->>'in_hand')::boolean = false, 'sitting out is skipped');
select pg_temp.check(pg_temp.st(7)->'seats'->0->'cards' = 'null'::jsonb, 'sitter-out has no cards');
select pg_temp.check((pg_temp.seat(pg_temp.act(7, 'back'), 1)->>'sitting_out')::boolean = false, 'back clears sitting out');
do $$ declare v jsonb; begin
  v := pg_temp.st(11);   -- hand 4: button 5, SB 3, BB 4, UTG 5
  perform pg_temp.check((v->>'button')::int = 5 and (v->>'to_act')::int = 5, 'hand 4 positions: ' || v::text);
  perform pg_temp.act(11, 'fold');
  v := pg_temp.act(9, 'fold');
  perform pg_temp.check(v->>'phase' = 'showdown' and v->'last_hand'->'winners' = '[{"seat":4,"name":"Loser 10","amount":20,"hand_name":null}]'::jsonb
                        and (v->'last_hand'->>'shown')::boolean = false, 'folded to the big blind, no cards shown: ' || v::text);
  perform pg_temp.check((select count(*) from jsonb_array_elements(pg_temp.st(9)->'seats') x where x->'cards' <> 'null'::jsonb) = 1,
    'no showdown: nobody else''s cards revealed');
end $$;
select pg_temp.check(pg_temp.riding_sum((select v from ids where k = 't1')) = 6810, 'riding conserved after a walk');
select pg_temp.check((select sum(pg_temp.wallet(n) + pg_temp.riding(n)) from generate_series(7, 12) n) = 60000, 'wallet+riding still 60000');

-- ---------------------------------------------------------------------------
-- Idle 90 s between hands: cashed out and stood up by the next tick, which then
-- deals the rest a new (shuffled) hand.
-- ---------------------------------------------------------------------------
create temp table before_idle as select pg_temp.wallet(11) w, pg_temp.riding(11) r;
update public.casino_seats set last_seen = now() - interval '91 seconds'
 where user_id = pg_temp.u(11) and game = 'holdem' and left_at is null;
select pg_temp.expire();
do $$ declare v jsonb; begin
  v := pg_temp.st(10);
  perform pg_temp.check(pg_temp.seat(v, 5) is null, 'idle seat stood up');
  perform pg_temp.check(v->>'phase' = 'preflop' and (v->>'hand_no')::int = 5, 'next hand dealt: ' || v::text);
  perform pg_temp.check(jsonb_array_length(pg_temp.seat(v, 4)->'cards') = 2, 'shuffled hand dealt to me');
end $$;
select pg_temp.check(pg_temp.tbl(11) is null and pg_temp.wallet(11) = (select w + r from before_idle), 'idle stack returned to the wallet');
select pg_temp.check((select sum(pg_temp.wallet(n) + pg_temp.riding(n)) from generate_series(7, 12) n)
                   + (select coalesce(sum(total), 0) from public.casino_holdem_nl_players
                       where table_id = (select v from ids where k = 't1') and in_hand and folded) = 60000,
  'wallet+riding (+dead blinds) conserved through the idle cash out');
-- the seat that stood is free again and a newcomer joins mid-hand without cards
select pg_temp.check((pg_temp.rpc(1, 'public.casino_sit(''holdem'', false, ' || (select v from ids where k = 't1') || ')')->>'seat')::int = 2, 'free seat reused');
select pg_temp.check((pg_temp.seat(pg_temp.st(1), 2)->>'in_hand')::boolean = false and pg_temp.seat(pg_temp.st(1), 2)->'cards' = 'null'::jsonb, 'newcomer waits for the next hand');
select pg_temp.check((pg_temp.buy(1, 1000)->'me'->>'stack')::int = 1000, 'newcomer buys in mid-hand (not in the hand)');

-- ---------------------------------------------------------------------------
-- Stand up always works. Hand 5 at table one (shuffled) has seats 1 3 4 in it;
-- L sits at seat 2 waiting for the next hand.
--   not in the hand: cash out now;
--   all in: marked leaving, cashed out and stood up when the hand ends;
--   still live: folded on the spot (chips in the pot stay there), cash out now.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.user_at(t bigint, s int) returns int language sql as $$
  select n from unnest(array[1, 4, 7, 8, 9, 10, 11, 12]) n
   where exists (select 1 from public.casino_seats x where x.user_id = pg_temp.u(n) and x.table_id = t and x.seat = s and x.left_at is null) $$;
create temp table before_stand as
  select sum(pg_temp.wallet(n) + pg_temp.riding(n)) w from unnest(array[1, 7, 9, 10]) n;
select pg_temp.check((pg_temp.stand(1)->>'cashed_out')::int = 1000 and pg_temp.tbl(1) is null, 'not in the hand: stand cashes out now');
do $$ declare v jsonb; t bigint := (select ids.v from ids where ids.k = 't1'); a int; b int; c int; ua int; ub int; uc int; dead bigint; begin
  v := pg_temp.st(7);
  perform pg_temp.check(v->>'phase' = 'preflop', 'hand 5 live: ' || v::text);
  a := (v->>'to_act')::int; ua := pg_temp.user_at(t, a);
  v := pg_temp.act(ua, 'allin');
  c := (v->>'to_act')::int; uc := pg_temp.user_at(t, c);
  b := (select x from unnest(array[1, 3, 4]) x where x <> a and x <> c); ub := pg_temp.user_at(t, b);
  -- A (all in) stands: leaving, still seated, stake still in play
  v := pg_temp.stand(ua);
  perform pg_temp.check((v->'me'->>'leaving')::boolean and pg_temp.tbl(ua) = t and pg_temp.riding(ua) > 0, 'all in stand: leaving after the hand: ' || v::text);
  -- B (live, not his turn) stands: folded, cashed out, gone; the hand goes on
  dead := (select p.total from public.casino_holdem_nl_players p join public.casino_seats s on s.id = p.seat_id
            where s.user_id = pg_temp.u(ub) and s.left_at is null);
  v := pg_temp.stand(ub);
  perform pg_temp.check(v->'table' = 'null'::jsonb and pg_temp.tbl(ub) is null and pg_temp.riding(ub) = 0, 'live stand: folded and cashed out: ' || v::text);
  perform pg_temp.check((select p.folded and p.last_action = 'Left' and p.total = dead from public.casino_holdem_nl_players p
                          join public.casino_seats s on s.id = p.seat_id where s.user_id = pg_temp.u(ub) order by s.id desc limit 1),
    'his blind stays in the pot');
  v := pg_temp.st(uc);
  perform pg_temp.check(v->>'phase' = 'preflop' and (v->>'to_act')::int = c, 'hand goes on: ' || v::text);
  v := pg_temp.act(uc, 'call');
  perform pg_temp.check(v->>'phase' = 'showdown', 'all in called, board run out: ' || v::text);
  -- the leaver keeps the seat until the showdown has been seen, then the next tick cashes them out
  v := pg_temp.st(ua);
  perform pg_temp.check(v->>'phase' = 'showdown' and (v->'me'->>'leaving')::boolean and pg_temp.tbl(ua) = t, 'leaver sees how it ended: ' || v::text);
  update public.casino_tables set phase_at = now() where id = t;
  perform pg_temp.st(uc);
  perform pg_temp.check(pg_temp.tbl(ua) is null and pg_temp.riding(ua) = 0, 'leaver cashed out and stood up after the show');
  perform pg_temp.check((pg_temp.rpc(ua, 'public.casino_status()')->>'riding')::int = 0, 'casino_status riding 0 for the leaver');
  perform pg_temp.check((pg_temp.st(ua)->'table') = 'null'::jsonb, 'leaver sees no table');
end $$;
select pg_temp.check((select sum(pg_temp.wallet(n) + pg_temp.riding(n)) from unnest(array[1, 7, 9, 10]) n) = (select w from before_stand),
  'wallet+riding conserved through the stand-ups');
-- someone who timed out to the lobby mid-hand after folding also just leaves
-- (covered above in six-max). Stand twice is harmless.
select pg_temp.check(pg_temp.stand(1)->'table' = 'null'::jsonb, 'standing when not seated is a no-op');

-- ---------------------------------------------------------------------------
-- Account removal: deleting a seated user's auth row cascades through the seat.
-- ---------------------------------------------------------------------------
select pg_temp.check(pg_temp.tbl(4) is not null, 'L2 still seated at table two');
delete from auth.users where id = pg_temp.u(4);
select pg_temp.check(not exists (select 1 from public.casino_seats where user_id = pg_temp.u(4)), 'seats cascade');
select pg_temp.check(not exists (select 1 from public.casino_holdem_nl_players p
                                  where not p.bot and not exists (select 1 from public.casino_seats s where s.id = p.seat_id)), 'player rows cascade');
select 'holdem: all passed';
