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
do $$ declare n int; begin
  foreach n in array array[1, 4, 7, 8, 9, 10, 11, 12] loop perform pg_temp.rpc(n, 'public.casino_enter()'); end loop;
end $$;
create or replace function pg_temp.hold(t bigint) returns void language sql as $$
  update public.casino_tables set phase = 'showdown', phase_at = now() + interval '1 hour' where id = t $$;
create or replace function pg_temp.expire(t bigint) returns void language sql as $$
  update public.casino_tables set phase_at = now() - interval '1 second' where id = t $$;
-- every user's ledger adds up to the wallet (casino_enter's 10,000 is a ledger row too)
create or replace function pg_temp.ledger_ok() returns boolean language sql as $$
  select not exists (select 1 from public.casino_wallets w
                      where w.balance <> coalesce((select sum(delta) from public.casino_ledger l where l.user_id = w.user_id), 0)) $$;
select pg_temp.check(pg_temp.ledger_ok(), 'ledger == wallet at the start');

-- ---------------------------------------------------------------------------
-- Hand names.
-- ---------------------------------------------------------------------------
select pg_temp.check(public.casino_holdem_hand_desc(public.casino_holdem_rank7(pg_temp.hand(x.c))) = x.want, x.c || ' -> ' || x.want)
  from (values ('AS KS QS JS TS 2D 3C', 'Royal Flush'), ('5H 6H 7H 8H 9H KD KC', 'Straight Flush, Nine high'),
               ('AC 2C 3C 4C 5C KD KH', 'Straight Flush, Five high'), ('9S 9H 9D 9C KS 2D 3C', 'Four of a Kind, Nines'),
               ('KS KH KD 3C 3S 3D 2H', 'Full House, Kings full of Threes'), ('2D 7D 9D JD KD 4D AC', 'Flush, King high'),
               ('AS 2H 3D 4C 5S 9D KH', 'Straight, Five high'), ('7S 7H 7D KC 2S 9D 4H', 'Three of a Kind, Sevens'),
               ('JS JH 4D 4C 9S 2D 3H', 'Two Pair, Jacks and Fours'), ('TS TH AD 8C 4S 3D 2H', 'Pair of Tens'),
               ('AS JH 9D 7C 5S 3D 2H', 'High Card, Ace')) x(c, want);
select pg_temp.check(pg_temp.err(7, 'public.casino_holdem_hand_desc(1)') like 'permission denied%', 'client hand_desc');
select pg_temp.check(pg_temp.err(7, 'public.casino_holdem_bot_move(1)') like 'permission denied%', 'client bot_move');
select pg_temp.check(pg_temp.err(7, 'public.casino_holdem_play(1, 1, ''fold'', null)') like 'permission denied%', 'client do');
select pg_temp.check(pg_temp.err(7, 'public.casino_holdem_equity(''{0,1}''::int[], ''{}''::int[], 1, 5)') like 'permission denied%', 'client equity');
select pg_temp.check(pg_temp.err(7, 'public.casino_holdem_add(1, 100)') like 'permission denied%', 'client add');
select pg_temp.check(pg_temp.err(7, 'public.casino_holdem_bots_upkeep(1)') like 'permission denied%', 'client upkeep');
select pg_temp.check(pg_temp.err(3, 'public.casino_holdem_solo(3, 1000)') like 'casino: league members only%', 'no-team user cannot open a bot table');

-- ---------------------------------------------------------------------------
-- Blinds and the button across three hands: 3-handed twice, then heads-up.
-- ---------------------------------------------------------------------------
do $$ declare r jsonb; begin
  r := pg_temp.rpc(7, 'public.casino_sit(''holdem'')');
  insert into ids values ('ta', (r->>'table_id')::bigint);
  perform pg_temp.hold((r->>'table_id')::bigint);
  perform pg_temp.rpc(8, 'public.casino_sit(''holdem'')');
  perform pg_temp.rpc(9, 'public.casino_sit(''holdem'')');
  perform pg_temp.buy(7, 2000); perform pg_temp.buy(8, 2000); perform pg_temp.buy(9, 2000);
end $$;
select public.casino_holdem_start_hand((select v from ids where k = 'ta'), '{}');
do $$ declare v jsonb; begin
  v := pg_temp.st(7);
  perform pg_temp.check((v->>'button')::int = 1 and (v->>'sb_seat')::int = 2 and (v->>'bb_seat')::int = 3 and (v->>'to_act')::int = 1,
    'hand 1: button 1, SB 2, BB 3, button first: ' || v::text);
  perform pg_temp.check((pg_temp.seat(v, 2)->>'bet')::int = 10 and (pg_temp.seat(v, 3)->>'bet')::int = 20, 'hand 1 blinds');
  perform pg_temp.act(7, 'fold');
  v := pg_temp.act(8, 'call');
  perform pg_temp.check((v->>'to_act')::int = 3 and (v->'me'->'can'->>'check') is not null, 'big blind gets the option');
  v := pg_temp.act(9, 'check');
  perform pg_temp.check(v->>'phase' = 'flop' and (v->>'to_act')::int = 2, 'flop: small blind first');
  perform pg_temp.act(8, 'fold');
end $$;
select pg_temp.expire((select v from ids where k = 'ta'));
select pg_temp.hold((select v from ids where k = 'ta'));
select public.casino_holdem_start_hand((select v from ids where k = 'ta'), '{}');
do $$ declare v jsonb; begin
  v := pg_temp.st(7);
  perform pg_temp.check((v->>'button')::int = 2 and (v->>'sb_seat')::int = 3 and (v->>'bb_seat')::int = 1 and (v->>'to_act')::int = 2,
    'hand 2: button 2, SB 3, BB 1: ' || v::text);
  perform pg_temp.act(8, 'fold');
  v := pg_temp.act(9, 'fold');
  perform pg_temp.check(v->>'phase' = 'showdown', 'hand 2 walk');
end $$;
-- seat 3 leaves: heads-up. Button moves to seat 1, which posts the small blind
-- and acts first preflop, last after the flop.
select pg_temp.stand(9);
select pg_temp.hold((select v from ids where k = 'ta'));
select public.casino_holdem_start_hand((select v from ids where k = 'ta'), '{}');
do $$ declare v jsonb; begin
  v := pg_temp.st(7);
  perform pg_temp.check((v->>'button')::int = 1 and (v->>'sb_seat')::int = 1 and (v->>'bb_seat')::int = 2 and (v->>'to_act')::int = 1,
    'hand 3 heads-up: button posts SB, acts first: ' || v::text);
  perform pg_temp.check((pg_temp.seat(v, 1)->>'bet')::int = 10 and (pg_temp.seat(v, 2)->>'bet')::int = 20, 'heads-up blinds');
  perform pg_temp.act(7, 'call');
  v := pg_temp.act(8, 'check');
  perform pg_temp.check(v->>'phase' = 'flop' and (v->>'to_act')::int = 2, 'heads-up flop: big blind first, button last');
  v := pg_temp.act(8, 'check');
  perform pg_temp.check((v->>'to_act')::int = 1, 'button acts last');
  -- min bet is the big blind, and a raise must be at least the last bet
  perform pg_temp.check(pg_temp.err(7, 'public.casino_holdem_act(''bet'', 10)') like 'casino: the minimum is 20%', 'bet under the big blind');
  perform pg_temp.act(7, 'bet', 100);
  perform pg_temp.check(pg_temp.err(8, 'public.casino_holdem_act(''raise'', 150)') like 'casino: the minimum is 200%', 'raise under 2x refused');
  v := pg_temp.act(8, 'raise', 200);
  perform pg_temp.check((v->>'min_raise')::int = 100 and (v->>'cur_bet')::int = 200, 'min raise 100 to 200');
  perform pg_temp.check(pg_temp.err(7, 'public.casino_holdem_act(''raise'', 250)') like 'casino: the minimum is 300%', 're-raise under the last increment');
  perform pg_temp.act(7, 'fold');
end $$;
select pg_temp.check(pg_temp.ledger_ok(), 'ledger == wallet after the rotation hands');

-- ---------------------------------------------------------------------------
-- A short all-in does not reopen the betting. Table B: seat 1 (L10) 2000,
-- seat 2 (L11) 2000, seat 3 (L12) 400. Button 1, SB 2, BB 3.
-- ---------------------------------------------------------------------------
-- Seats 1 and 2 stand; three new players take table A's seats 1 2 3.
-- The button was on 1, so it moves to 2: SB 3, BB 1.
select pg_temp.stand(7), pg_temp.stand(8);
do $$ declare n int; begin
  for n in 10..12 loop perform pg_temp.rpc(n, 'public.casino_sit(''holdem'')'); end loop;
end $$;
select pg_temp.hold((select v from ids where k = 'ta'));
select pg_temp.buy(10, 400), pg_temp.buy(11, 2000), pg_temp.buy(12, 2000);
select public.casino_holdem_start_hand((select v from ids where k = 'ta'), '{}');
do $$ declare v jsonb; begin
  v := pg_temp.st(11);
  perform pg_temp.check((v->>'button')::int = 2 and (v->>'bb_seat')::int = 1 and (v->>'to_act')::int = 2, 'short all-in setup: ' || v::text);
  perform pg_temp.act(11, 'raise', 300);      -- seat 2 raises to 300 (a raise of 280)
  perform pg_temp.act(12, 'call');            -- seat 3 calls 300
  v := pg_temp.act(10, 'allin');              -- seat 1 all in for 400: +100, not a full raise
  perform pg_temp.check((v->>'cur_bet')::int = 400 and (v->>'min_raise')::int = 280, 'short all-in keeps the min raise: ' || v::text);
  v := pg_temp.st(11);
  perform pg_temp.check((v->>'to_act')::int = 2 and (v->'me'->'can'->>'raise')::boolean = false
                        and (v->'me'->'can'->>'call')::boolean and (v->'me'->'can'->>'call_amount')::int = 100,
    'seat 2 may only call or fold: ' || (v->'me'->'can')::text);
  perform pg_temp.check(pg_temp.err(11, 'public.casino_holdem_act(''raise'', 1000)') like 'casino: a short all in does not reopen%', 're-raise refused');
  perform pg_temp.check(pg_temp.err(11, 'public.casino_holdem_act(''allin'')') like 'casino: a short all in does not reopen%', 'all-in re-raise refused');
  perform pg_temp.act(11, 'call');
  v := pg_temp.st(12);
  perform pg_temp.check((v->>'to_act')::int = 3 and (v->'me'->'can'->>'raise')::boolean = false, 'seat 3 locked too');
  v := pg_temp.act(12, 'call');
  perform pg_temp.check(v->>'phase' = 'flop' and (v->>'pot_total')::int = 1200, 'flop after the calls: ' || v::text);
  -- next street: everyone may bet and raise again
  perform pg_temp.check((pg_temp.st(12)->'me'->'can'->>'bet')::boolean, 'seat 3 first to act on the flop can bet');
  perform pg_temp.act(12, 'bet', 100);
  v := pg_temp.st(11);
  perform pg_temp.check((v->'me'->'can'->>'raise')::boolean, 'new street reopens raising');
  perform pg_temp.act(11, 'fold');
end $$;
select pg_temp.check(pg_temp.ledger_ok(), 'ledger == wallet after the short all-in hand');
-- a player who had NOT acted yet may still raise over a short all-in (4-handed preflop)
-- is covered by casino_holdem_can: locked only for players who already acted.
select pg_temp.check((public.casino_holdem_can(1000, 0, 400, 280, false)->>'raise')::boolean
                 and not (public.casino_holdem_can(1000, 300, 400, 280, true)->>'raise')::boolean
                 and (public.casino_holdem_can(1000, 300, 700, 280, true)->>'raise')::boolean, 'can(): locked, and reopened by a full raise total');

-- ---------------------------------------------------------------------------
-- 3-way side pots with different stacks: 400 / 900 / 2000 all in preflop.
-- ---------------------------------------------------------------------------
select pg_temp.stand(10), pg_temp.stand(11), pg_temp.stand(12);
do $$ declare n int; begin
  for n in 7..9 loop perform pg_temp.rpc(n, 'public.casino_sit(''holdem'')'); end loop;
end $$;
select pg_temp.hold((select v from ids where k = 'ta'));
select pg_temp.buy(7, 400), pg_temp.buy(8, 900), pg_temp.buy(9, 2000);
create temp table before_side as select sum(pg_temp.wallet(n) + pg_temp.riding(n)) w from generate_series(7, 9) n;
-- button moves 2 -> 3: SB 1, BB 2, UTG 3. Deal order 1 2 3.
select public.casino_holdem_start_hand((select v from ids where k = 'ta'),
  pg_temp.mkdeck(array['AS AH', 'KS KH', 'QS QH'], '2C 7D 9S JC 3H'));
do $$ declare v jsonb; begin
  v := pg_temp.st(9);
  perform pg_temp.check((v->>'button')::int = 3 and (v->>'sb_seat')::int = 1 and (v->>'to_act')::int = 3, 'side pot setup: ' || v::text);
  perform pg_temp.act(9, 'raise', 2000);
  perform pg_temp.act(7, 'allin');
  v := pg_temp.act(8, 'allin');
  perform pg_temp.check(v->>'phase' = 'showdown', 'all in, board run out: ' || v::text);
  perform pg_temp.check(v->'last_hand'->'pots' = '[{"amount":1200,"eligible":[1,2,3],"winners":[1]},{"amount":1000,"eligible":[2,3],"winners":[2]}]'::jsonb,
    'main + side pot, uncalled 1100 back: ' || (v->'last_hand'->'pots')::text);
  perform pg_temp.check(v->'last_hand'->'winners' = '[{"seat":1,"name":"Loser 7","amount":1200,"hand_name":"Pair of Aces"},{"seat":2,"name":"Loser 8","amount":1000,"hand_name":"Pair of Kings"}]'::jsonb,
    'winners named: ' || (v->'last_hand'->'winners')::text);
  perform pg_temp.check(pg_temp.seat(v, 3)->>'hand_name' = 'Pair of Queens' and pg_temp.seat(v, 3)->'cards' is not null, 'loser shown and named');
end $$;
select pg_temp.check(pg_temp.riding(7) = 1200 and pg_temp.riding(8) = 1000 and pg_temp.riding(9) = 1100, 'side pot ridings');
select pg_temp.check((select sum(pg_temp.wallet(n) + pg_temp.riding(n)) from generate_series(7, 9) n) = (select w from before_side), 'side pot conserved');

-- ---------------------------------------------------------------------------
-- Heads-up: big blind all in for less than 20 -> the small blind only matches it.
-- ---------------------------------------------------------------------------
select pg_temp.stand(7), pg_temp.stand(8), pg_temp.stand(9);
select pg_temp.rpc(10, 'public.casino_sit(''holdem'')'), pg_temp.rpc(11, 'public.casino_sit(''holdem'')');
select pg_temp.hold((select v from ids where k = 'ta'));
select pg_temp.buy(10, 1000), pg_temp.buy(11, 1000);
-- seat 2 down to 15 chips (as postgres, wallet moved through the ledger)
select public.casino_seat_settle((select id from public.casino_seats where user_id = pg_temp.u(11) and left_at is null), 985, 985, null);
update public.casino_holdem_tables set bb_seat = null where table_id = (select v from ids where k = 'ta');  -- a new pair: nobody had the last big blind
select public.casino_holdem_start_hand((select v from ids where k = 'ta'), '{}');
do $$ declare v jsonb; begin
  v := pg_temp.st(10);
  perform pg_temp.check((v->>'bb_seat')::int = 2 and (pg_temp.seat(v, 2)->>'allin')::boolean and (v->>'cur_bet')::int = 15
                        and (v->'me'->'can'->>'call_amount')::int = 5, 'short big blind: call 5: ' || v::text);
  v := pg_temp.act(10, 'call');
  perform pg_temp.check(v->>'phase' = 'showdown' and (v->>'pot_total')::int = 30, 'board run out for 30: ' || v::text);
end $$;
select pg_temp.check(pg_temp.riding(10) + pg_temp.riding(11) = 1015, 'short blind conserved');
select pg_temp.check(pg_temp.ledger_ok(), 'ledger == wallet after side pots');
select pg_temp.stand(10), pg_temp.stand(11);

-- ---------------------------------------------------------------------------
-- Solo vs Picky's bots: house money, wallet only via buy-in and cash out.
-- ---------------------------------------------------------------------------
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_solo(0, 1000)') like 'casino: pick 1 to 5 bots%', '0 bots refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_solo(6, 1000)') like 'casino: pick 1 to 5 bots%', '6 bots refused');
select pg_temp.check(pg_temp.err(1, 'public.casino_holdem_solo(3, 300)') like 'casino: the buy-in is 400%', 'buy-in under 400 refused');
select public.casino_apply(pg_temp.u(4), 'test', -9700, null);
select pg_temp.check(pg_temp.err(4, 'public.casino_holdem_solo(3, 1000)') like 'casino: not enough Picky Bucks%', 'bot table needs the buy-in');
select pg_temp.check(not exists (select 1 from public.casino_seats where user_id = pg_temp.u(4)), 'refused solo left no seat');
select pg_temp.rpc(4, 'public.casino_sit(''holdem'')');
select pg_temp.check(pg_temp.err(4, 'public.casino_holdem_solo(3, 400)') like 'casino: leave your table first%', 'seated at a public table: no solo');
do $$ declare v jsonb; t bigint; i int; ta int; me int; bots_acted int := 0; hn int; a jsonb; begin
  v := pg_temp.rpc(1, 'public.casino_holdem_solo(3, 1000)');
  t := (v->>'table_id')::bigint;
  insert into ids values ('solo', t);
  perform pg_temp.check((v->>'solo')::boolean and jsonb_array_length(v->'seats') = 4, 'you + 3 bots: ' || v::text);
  perform pg_temp.check((select count(*) from jsonb_array_elements(v->'seats') x where (x->>'bot')::boolean) = 3, 'three bots');
  perform pg_temp.check(v->>'phase' = 'preflop' and (v->>'hand_no')::int = 1, 'first hand dealt at once');
  perform pg_temp.check(pg_temp.wallet(1) = 9000 and pg_temp.riding(1) = 1000, 'buy-in from the wallet');
  perform pg_temp.check((select count(distinct x->>'name') from jsonb_array_elements(v->'seats') x) = 4, 'bot names differ');
  perform pg_temp.check((select bool_and(x->'cards' = 'null'::jsonb) from jsonb_array_elements(v->'seats') x where (x->>'bot')::boolean), 'bot cards hidden');
  perform pg_temp.check(pg_temp.err(7, 'public.casino_sit(''holdem'', false, ' || t || ')') like 'casino: table full%', 'nobody else joins a bot table');
  me := (v->'me'->>'seat')::int;
  for i in 1..400 loop
    v := pg_temp.st(1);
    hn := (v->>'hand_no')::int;
    exit when hn >= 6;
    if v->>'phase' in ('preflop', 'flop', 'turn', 'river') then
      ta := (v->>'to_act')::int;
      if ta = me then
        a := v->'me'->'can';
        if (a->>'check')::boolean then perform pg_temp.act(1, 'check');
        elsif (a->>'call_amount')::int <= 200 then perform pg_temp.act(1, 'call');
        else perform pg_temp.act(1, 'fold'); end if;
      else
        -- a bot's turn: nothing happens before its think time is up
        if (v->>'turn_ends_at')::timestamptz > now() then
          perform pg_temp.check((pg_temp.st(1)->>'to_act')::int = ta, 'bot waits for its think time');
          perform pg_temp.check((v->>'turn_ends_at')::timestamptz <= now() + interval '2 seconds', 'bot thinks 2 s at most');
        end if;
        perform pg_temp.expire(t);
        bots_acted := bots_acted + 1;
      end if;
    else
      if pg_temp.riding(1) = 0 then perform pg_temp.buy(1, 1000); end if;
      perform pg_temp.expire(t);
    end if;
  end loop;
  perform pg_temp.check(hn >= 6, 'six hands played against the bots, got ' || hn);
  perform pg_temp.check(bots_acted >= 6, 'bots acted ' || bots_acted);
  perform pg_temp.check(exists (select 1 from public.casino_holdem_nl_players where table_id = t and bot and last_action is not null), 'bot moves recorded');
end $$;
-- only user 1 moved money, only on the holdem buy-in path; bots never wrote the ledger
select pg_temp.check((select count(*) from public.casino_ledger where id > 0 and user_id <> pg_temp.u(1) and created_at >= (select min(created_at) from public.casino_ledger where note->>'solo' = 'true')) = 0,
  'nobody else''s wallet moved during the bot session');
select pg_temp.check((select bool_and(note->>'what' in ('holdem buy-in')) from public.casino_ledger
                       where user_id = pg_temp.u(1) and id >= (select min(id) from public.casino_ledger where note->>'solo' = 'true')), 'only buy-ins while seated');
select pg_temp.check(pg_temp.ledger_ok(), 'ledger == wallet with bots at the table');
select pg_temp.check((select sum(bot_stack) from public.casino_holdem_nl_players where table_id = (select v from ids where k = 'solo') and bot and not gone) > 0, 'bots hold house money');
-- resume: calling solo again goes back to the same table
select pg_temp.check((pg_temp.rpc(1, 'public.casino_holdem_solo(2, 500)')->>'table_id')::bigint = (select v from ids where k = 'solo'), 'solo again resumes');
-- stand: cash out through casino_seat_settle, bots go home
do $$ declare before bigint; r jsonb; v jsonb; begin
  -- finish any live hand first by folding / checking down
  for i in 1..200 loop
    v := pg_temp.st(1);
    exit when v->>'phase' not in ('preflop', 'flop', 'turn', 'river') or not (pg_temp.seat(v, 1)->>'in_hand')::boolean
              or (pg_temp.seat(v, 1)->>'folded')::boolean;
    if (v->>'to_act')::int = 1 then perform pg_temp.act(1, 'fold'); else perform pg_temp.expire((select x.v from ids x where x.k = 'solo')); end if;
  end loop;
  before := pg_temp.wallet(1) + pg_temp.riding(1);
  r := pg_temp.stand(1);
  perform pg_temp.check(r->'table' = 'null'::jsonb and pg_temp.wallet(1) = before, 'stand cashes out everything: ' || r::text);
end $$;
select pg_temp.check(not exists (select 1 from public.casino_holdem_nl_players where table_id = (select v from ids where k = 'solo') and bot and not gone), 'bots went home');
select pg_temp.check((select note->>'what' from public.casino_ledger where user_id = pg_temp.u(1) order by id desc limit 1) = 'holdem cash out', 'cash out on the ledger');
select pg_temp.check(pg_temp.ledger_ok(), 'ledger == wallet at the end');
select pg_temp.check(pg_temp.st(1)->'table' = 'null'::jsonb, 'not seated after standing');
select 'holdem_nl: all passed';
