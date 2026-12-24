-- Blackjack tables: shared vectors, stacked shoes, timers, public RPCs, money.
-- Run with tools/casino/run.sh blackjack. Any raised exception = FAIL.
--
-- THE VECTORS BLOCK BELOW IS SHARED. tools/casino/blackjack.test.mjs reads this
-- file, pulls out the JSON between the $vectors$ markers and runs the same cases
-- against js/casino/blackjackLogic.js, so the SQL and the JS can't drift.
--
-- Cards are 0..51: rank = card % 13 (0 A, 1 2, ... 8 9, 9 10, 10 J, 11 Q, 12 K),
-- suit = card / 13 (+0 spades, +13 hearts, +26 diamonds, +39 clubs).
-- A round's deck is dealt: card 1 to every seat (seat order), dealer up, card 2
-- to every seat, dealer hole, then in the order the actions draw. "actions" are
-- [seat, action] in the order they happen; results/payouts are per seat, per hand.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
-- Test losers by seat index: 1 = L 1111, 2 = L2 4444, 3..8 = a0000000-...-7..c.
create or replace function pg_temp.u(i int) returns uuid language sql as $$
  select case i when 1 then '11111111-1111-1111-1111-111111111111'::uuid
                when 2 then '44444444-4444-4444-4444-444444444444'::uuid
                else ('a0000000-0000-0000-0000-00000000000' || to_hex(i + 4))::uuid end
$$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u
$$;
create or replace function pg_temp.sit(u uuid, solo boolean, tbl bigint) returns bigint language plpgsql as $$
begin
  perform casino_test.as_user(u);
  return (public.casino_sit('blackjack', solo, tbl)->>'table_id')::bigint;
end $$;
create or replace function pg_temp.leave(u uuid) returns void language plpgsql as $$
begin perform casino_test.as_user(u); perform public.casino_leave('blackjack'); end $$;
create or replace function pg_temp.new_table() returns bigint language sql as $$
  insert into public.casino_tables (game, private, max_seats) values ('blackjack', false, 6) returning id
$$;
-- Push a table's clock back (simulates waiting).
create or replace function pg_temp.age(tbl bigint, secs int) returns void language sql as $$
  update public.casino_tables set phase_at = phase_at - make_interval(secs => secs) where id = tbl;
  update public.casino_seats set state = jsonb_set(state, '{acted_at}',
           to_jsonb((state->>'acted_at')::timestamptz - make_interval(secs => secs)))
   where table_id = tbl and state->>'acted_at' is not null;
$$;
create or replace function pg_temp.seat_of(v jsonb, n int) returns jsonb language sql as $$
  select s from jsonb_array_elements(v->'seats') s where (s->>'seat')::int = n
$$;

create temp table vec as select $vectors$
{
  "totals": [
    [[0, 12], 21, true],
    [[0, 13], 12, true],
    [[0, 13, 26], 13, true],
    [[0, 5], 17, true],
    [[0, 5, 12], 17, false],
    [[9, 10, 1], 22, false],
    [[0, 13, 26, 39, 8], 13, false],
    [[0, 13, 26, 39, 7], 12, false],
    [[0, 13, 26, 39, 6], 21, true],
    [[4, 5], 11, false],
    [[11, 25], 20, false],
    [[], 0, false]
  ],
  "naturals": [
    [[0, 9], true], [[9, 0], true], [[0, 12], true], [[26, 23], true],
    [[0, 5, 4], false], [[10, 11], false], [[0, 13], false]
  ],
  "split": [
    [[12, 25], true], [[12, 11], false], [[12, 10], false], [[9, 10], false], [[7, 20], true],
    [[9, 22], true], [[0, 13], true], [[4, 17], true], [[11, 24], true],
    [[10, 35], false], [[4, 5], false], [[0, 9], false], [[7, 7, 7], false]
  ],
  "dealer": [
    [[9, 6], [4], [9, 6]],
    [[0, 5], [4], [0, 5]],
    [[9, 5], [4, 4], [9, 5, 4]],
    [[1, 2], [0, 3, 9], [1, 2, 0, 3]],
    [[9, 5], [9], [9, 5, 9]],
    [[0, 4], [0, 9], [0, 4, 0]],
    [[5, 0], [9], [5, 0]],
    [[0, 0], [4, 9], [0, 0, 4]]
  ],
  "settle": [
    [[0, 12], 100, false, [9, 6], "blackjack", 250],
    [[0, 12], 25, false, [9, 6], "blackjack", 62],
    [[0, 9], 1, false, [9, 7], "blackjack", 2],
    [[0, 9], 3, false, [9, 7], "blackjack", 7],
    [[0, 9], 1000000, false, [9, 7], "blackjack", 2500000],
    [[0, 12], 100, false, [9, 5, 4], "blackjack", 250],
    [[9, 8], 100, false, [9, 6], "win", 200],
    [[9, 3], 100, false, [9, 5, 9], "win", 200],
    [[9, 6], 100, false, [9, 6], "push", 100],
    [[9, 5], 100, false, [9, 7], "lose", 0],
    [[9, 5, 9], 100, false, [9, 6], "bust", 0],
    [[9, 5, 9], 100, false, [9, 5, 9], "bust", 0],
    [[5, 4, 9], 200, false, [9, 7], "win", 400],
    [[5, 4, 1], 200, false, [9, 7], "lose", 0],
    [[9, 5, 12], 200, false, [9, 4, 9], "bust", 0],
    [[0, 9], 100, true, [9, 7], "win", 200],
    [[0, 9], 100, true, [9, 5, 4], "push", 100],
    [[0, 9], 100, false, [26, 22], "push", 100],
    [[9, 10], 100, false, [26, 22], "lose", 0],
    [[5, 4, 9], 100, false, [0, 9], "lose", 0]
  ],
  "rounds": [
    {"name": "player blackjack 3:2", "solo": true, "bets": [100], "deck": [0, 9, 12, 6, 1, 1], "actions": [],
     "results": [["blackjack"]], "payouts": [[250]], "payout": [250], "cost": [100], "dealer": [9, 6]},
    {"name": "odd bet blackjack floors", "solo": true, "bets": [25], "deck": [0, 9, 12, 6], "actions": [],
     "results": [["blackjack"]], "payouts": [[62]], "payout": [62], "cost": [25], "dealer": [9, 6]},
    {"name": "shoe values use v % 52", "solo": true, "bets": [100], "deck": [52, 113, 168, 266], "actions": [],
     "results": [["blackjack"]], "payouts": [[250]], "payout": [250], "cost": [100], "dealer": [9, 6], "cards": [[[0, 12]]]},
    {"name": "dealer peek blackjack", "solo": true, "bets": [100], "deck": [9, 0, 7, 12, 4], "actions": [[1, "no_insurance"]],
     "results": [["lose"]], "payouts": [[0]], "payout": [0], "cost": [100], "dealer": [0, 12]},
    {"name": "both blackjack push", "solo": true, "bets": [100], "deck": [0, 26, 9, 22], "actions": [[1, "no_insurance"]],
     "results": [["push"]], "payouts": [[100]], "payout": [100], "cost": [100], "dealer": [26, 22]},
    {"name": "hit and bust, dealer never draws", "solo": true, "bets": [100], "deck": [9, 9, 5, 6, 9, 4],
     "actions": [[1, "hit"]], "results": [["bust"]], "payouts": [[0]], "payout": [0], "cost": [100], "dealer": [9, 6]},
    {"name": "stand win", "solo": true, "bets": [100], "deck": [9, 9, 8, 7, 4],
     "actions": [[1, "stand"]], "results": [["win"]], "payouts": [[200]], "payout": [200], "cost": [100], "dealer": [9, 7]},
    {"name": "hit, stand, dealer busts", "solo": true, "bets": [100], "deck": [9, 9, 1, 5, 2, 9],
     "actions": [[1, "hit"], [1, "stand"]], "results": [["win"]], "payouts": [[200]], "payout": [200], "cost": [100], "dealer": [9, 5, 9]},
    {"name": "hit to 21 auto-stands", "solo": true, "bets": [100], "deck": [4, 9, 5, 7, 9, 4],
     "actions": [[1, "hit"]], "results": [["win"]], "payouts": [[200]], "payout": [200], "cost": [100], "dealer": [9, 7]},
    {"name": "dealer stands on soft 17", "solo": true, "bets": [100], "deck": [9, 0, 7, 5, 4],
     "actions": [[1, "no_insurance"], [1, "stand"]], "results": [["win"]], "payouts": [[200]], "payout": [200], "cost": [100], "dealer": [0, 5]},
    {"name": "dealer draws to 17", "solo": true, "bets": [100], "deck": [9, 1, 8, 2, 0, 3, 9],
     "actions": [[1, "stand"]], "results": [["lose"]], "payouts": [[0]], "payout": [0], "cost": [100], "dealer": [1, 2, 0, 3]},
    {"name": "push", "solo": true, "bets": [100], "deck": [9, 9, 7, 7],
     "actions": [[1, "stand"]], "results": [["push"]], "payouts": [[100]], "payout": [100], "cost": [100], "dealer": [9, 7]},
    {"name": "double win", "solo": true, "bets": [100], "deck": [5, 9, 4, 6, 9, 4],
     "actions": [[1, "double"]], "results": [["win"]], "payouts": [[400]], "payout": [400], "cost": [200], "dealer": [9, 6]},
    {"name": "double loss", "solo": true, "bets": [100], "deck": [5, 9, 4, 7, 1, 4],
     "actions": [[1, "double"]], "results": [["lose"]], "payouts": [[0]], "payout": [0], "cost": [200], "dealer": [9, 7]},
    {"name": "split 8s: win and bust", "solo": true, "bets": [100], "deck": [7, 9, 20, 6, 9, 4, 9],
     "actions": [[1, "split"], [1, "stand"], [1, "hit"]], "results": [["win", "bust"]], "payouts": [[200, 0]],
     "payout": [200], "cost": [200], "dealer": [9, 6]},
    {"name": "split K+K, double after split: push and 21", "solo": true, "bets": [100], "deck": [12, 9, 25, 7, 6, 0, 13],
     "actions": [[1, "split"], [1, "double"]], "results": [["push", "win"]], "payouts": [[200, 200]],
     "payout": [400], "cost": [300], "dealer": [9, 7]},
    {"name": "split aces one card each", "solo": true, "bets": [100], "deck": [0, 9, 13, 6, 12, 4, 3],
     "actions": [[1, "split"]], "results": [["win", "lose"]], "payouts": [[200, 0]], "payout": [200], "cost": [200], "dealer": [9, 6]},
    {"name": "split, both bust, dealer never draws", "solo": true, "bets": [50], "deck": [9, 9, 22, 5, 5, 4, 9, 9, 2],
     "actions": [[1, "split"], [1, "hit"], [1, "hit"]], "results": [["bust", "bust"]], "payouts": [[0, 0]],
     "payout": [0], "cost": [100], "dealer": [9, 5]},
    {"name": "two players: double win and stand win", "solo": false, "bets": [100, 200], "deck": [9, 5, 9, 8, 4, 6, 9, 4],
     "actions": [[1, "stand"], [2, "double"]], "results": [["win"], ["win"]], "payouts": [[200], [800]],
     "payout": [200, 800], "cost": [100, 400], "dealer": [9, 6]},
    {"name": "two players: blackjack and bust, dealer never draws", "solo": false, "bets": [100, 100], "deck": [0, 9, 9, 12, 5, 5, 9, 4],
     "actions": [[2, "hit"]], "results": [["blackjack"], ["bust"]], "payouts": [[250], [0]],
     "payout": [250, 0], "cost": [100, 100], "dealer": [9, 5]},
    {"name": "two players: dealer peek blackjack", "solo": false, "bets": [100, 100], "deck": [0, 9, 26, 12, 10, 22],
     "actions": [[2, "no_insurance"], [1, "even_money"]], "results": [["even_money"], ["lose"]], "payouts": [[200], [0]],
     "payout": [200, 0], "cost": [100, 100], "dealer": [26, 22]},
    {"name": "six players, in seat order", "solo": false, "bets": [10, 20, 30, 40, 50, 60],
     "deck": [9, 7, 4, 0, 9, 9, 9, 8, 20, 5, 12, 5, 25, 5, 2, 1, 9, 6, 9, 8, 3, 4],
     "actions": [[1, "stand"], [2, "split"], [2, "double"], [2, "hit"], [2, "stand"], [3, "double"], [5, "hit"], [6, "stand"]],
     "results": [["lose"], ["win", "lose"], ["win"], ["blackjack"], ["bust"], ["push"]],
     "payouts": [[0], [80, 0], [120], [100], [0], [60]],
     "payout": [0, 80, 120, 100, 0, 60], "cost": [10, 60, 60, 40, 50, 60], "dealer": [9, 5, 3]}
  ]
}
$vectors$::jsonb as j;

-- ---------- pure helpers against the shared vectors ----------
do $$
declare j jsonb := (select j from vec); x jsonb; c int[];
begin
  for x in select e from jsonb_array_elements(j->'totals') e loop
    c := public.casino_bj_ints(x->0);
    perform pg_temp.check(public.casino_bj_total(c) = (x->>1)::int, 'total ' || x::text);
    perform pg_temp.check(public.casino_bj_soft(c) = (x->>2)::boolean, 'soft ' || x::text);
  end loop;
  for x in select e from jsonb_array_elements(j->'naturals') e loop
    perform pg_temp.check(public.casino_bj_natural(public.casino_bj_ints(x->0)) = (x->>1)::boolean, 'natural ' || x::text);
  end loop;
  for x in select e from jsonb_array_elements(j->'split') e loop
    perform pg_temp.check(public.casino_bj_can_split(public.casino_bj_ints(x->0)) = (x->>1)::boolean, 'split ' || x::text);
  end loop;
  for x in select e from jsonb_array_elements(j->'dealer') e loop
    perform pg_temp.check(to_jsonb(public.casino_bj_dealer_play(public.casino_bj_ints(x->0), public.casino_bj_ints(x->1))) = x->2,
      'dealer ' || x::text);
  end loop;
  for x in select e from jsonb_array_elements(j->'settle') e loop
    perform pg_temp.check(public.casino_bj_settle_hand(public.casino_bj_ints(x->0), (x->>1)::bigint, (x->>2)::boolean,
      public.casino_bj_ints(x->3)) = jsonb_build_object('result', x->>4, 'payout', (x->>5)::bigint), 'settle ' || x::text);
  end loop;
end $$;

-- Wallets (10,000 each) for the eight losers and the commissioner.
do $$ begin
  for i in 1 .. 8 loop perform casino_test.as_user(pg_temp.u(i)); perform public.casino_enter(); end loop;
  perform casino_test.as_user('66666666-6666-6666-6666-666666666666'); perform public.casino_enter();
end $$;

-- ---------- every shared round, stacked, through the internals ----------
do $$
declare j jsonb := (select j from vec); r jsonb; n text; k int; i int; tid bigint; v jsonb; s jsonb; a jsonb;
        b0 bigint[]; solo boolean; uid uuid;
begin
  for r in select e from jsonb_array_elements(j->'rounds') e loop
    n := r->>'name'; k := jsonb_array_length(r->'bets'); solo := (r->>'solo')::boolean;
    tid := case when solo then null else pg_temp.new_table() end;
    b0 := '{}';
    for i in 1 .. k loop
      tid := pg_temp.sit(pg_temp.u(i), solo, tid);
      b0 := b0 || pg_temp.bal(pg_temp.u(i));
    end loop;
    for i in 1 .. k loop
      v := public.casino_bj_place(pg_temp.u(i), (r->'bets'->>(i - 1))::bigint, public.casino_bj_ints(r->'deck'));
      if i < k then
        perform pg_temp.check(v->>'phase' = 'betting' and v->'phase_ends_at' <> 'null'::jsonb, n || ': waits for seat ' || (i + 1));
        perform pg_temp.check((v->'can'->>'bet')::boolean = false, n || ': no second bet');
      end if;
    end loop;
    perform pg_temp.check((v->>'hand_no')::int >= 1, n || ': dealt');
    for a in select e from jsonb_array_elements(r->'actions') e loop
      uid := pg_temp.u((a->>0)::int);
      v := public.casino_bj_view(tid, uid);
      perform pg_temp.check(v->>'phase' in ('playing', 'insurance'), n || ': playing before ' || a::text);
      perform pg_temp.check(v->'dealer'->'cards'->1 = 'null'::jsonb, n || ': hole hidden before ' || a::text);
      perform pg_temp.check((v->'can'->>(a->>1))::boolean, n || ': can ' || a::text || ' ' || (v->'can')::text);
      v := public.casino_bj_move(uid, a->>1);
    end loop;
    v := public.casino_bj_view(tid, pg_temp.u(1));
    perform pg_temp.check(v->>'phase' = case when solo then 'betting' else 'done' end, n || ': phase ' || (v->>'phase'));
    perform pg_temp.check(v->'dealer'->'cards' = r->'dealer', n || ': dealer ' || (v->'dealer')::text);
    perform pg_temp.check(jsonb_array_length(v->'seats') = k, n || ': seats');
    for i in 1 .. k loop
      s := pg_temp.seat_of(v, i);
      perform pg_temp.check((s->>'me')::boolean = (i = 1), n || ': me flag');
      perform pg_temp.check((select jsonb_agg(h->'result') from jsonb_array_elements(s->'hands') h) = r->'results'->(i - 1),
        n || ': seat ' || i || ' results ' || (s->'hands')::text);
      perform pg_temp.check((select jsonb_agg(h->'payout') from jsonb_array_elements(s->'hands') h) = r->'payouts'->(i - 1),
        n || ': seat ' || i || ' payouts ' || (s->'hands')::text);
      perform pg_temp.check(s->'payout' = r->'payout'->(i - 1), n || ': seat ' || i || ' payout');
      perform pg_temp.check((s->>'bet')::bigint = (r->'bets'->>(i - 1))::bigint and s->'active' = 'null'::jsonb, n || ': seat ' || i || ' bet/active');
      if r ? 'cards' then perform pg_temp.check((select jsonb_agg(h->'cards') from jsonb_array_elements(s->'hands') h) = r->'cards'->(i - 1), n || ': cards'); end if;
      uid := pg_temp.u(i);
      perform pg_temp.check(pg_temp.bal(uid) = b0[i] - (r->'cost'->>(i - 1))::bigint + (r->'payout'->>(i - 1))::bigint,
        n || ': seat ' || i || ' balance ' || pg_temp.bal(uid));
      perform pg_temp.check((select sum(delta) from public.casino_ledger where user_id = uid and (note->>'table')::bigint = tid)
        = (r->'payout'->>(i - 1))::bigint - (r->'cost'->>(i - 1))::bigint, n || ': seat ' || i || ' ledger net');
      perform pg_temp.check((select count(*) from public.casino_ledger where user_id = uid and (note->>'table')::bigint = tid and note->>'kind' = 'payout')
        = case when (r->'payout'->>(i - 1))::bigint > 0 then 1 else 0 end, n || ': one payout credit');
      perform pg_temp.check((select riding from public.casino_seats where user_id = uid and game = 'blackjack' and left_at is null) = 0,
        n || ': nothing riding');
      perform pg_temp.check(pg_temp.bal(uid) = (select balance from public.casino_wallets where user_id = uid)
        and (pg_temp.seat_of(public.casino_bj_view(tid, uid), i)->>'me')::boolean, n || ': view per user');
    end loop;
    perform pg_temp.check((v->>'balance')::bigint = pg_temp.bal(pg_temp.u(1)), n || ': view balance');
    perform pg_temp.check(v->'can' = ('{"bet": ' || solo::text || ', "hit": false, "stand": false, "double": false, "split": false, "surrender": false, "insurance": false, "no_insurance": false, "even_money": false}')::jsonb, n || ': can after ' || (v->'can')::text);
    for i in 1 .. k loop perform pg_temp.leave(pg_temp.u(i)); end loop;
  end loop;
end $$;

-- ---------- solo through the public RPCs: deals immediately, view hides the shoe ----------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_bj_state() = jsonb_build_object('table', null, 'balance', pg_temp.bal('11111111-1111-1111-1111-111111111111')), 'not seated');
do $$ begin perform public.casino_bj_bet(100); raise exception 'FAIL: bet unseated';
exception when raise_exception then if sqlerrm <> 'casino: sit down first' then raise; end if; end $$;
select public.casino_sit('blackjack', true);
do $$
declare v jsonb; b0 bigint := (select balance from public.casino_wallets); i int := 0;
begin
  v := public.casino_bj_state();
  perform pg_temp.check(v->>'phase' = 'betting' and (v->>'solo')::boolean and (v->'can'->>'bet')::boolean
    and v->'phase_ends_at' = 'null'::jsonb and v->'dealer' = '{"cards": [], "total": 0}', 'fresh solo table ' || v::text);
  v := public.casino_bj_bet(300);
  perform pg_temp.check((v->>'hand_no')::int = 1 and v->>'phase' in ('playing', 'insurance', 'betting'), 'solo dealt on the bet');
  if v->>'phase' in ('playing', 'insurance') then
    perform pg_temp.check(v->'dealer'->'cards'->1 = 'null'::jsonb and v->'phase_ends_at' = 'null'::jsonb, 'solo hole hidden, no clock');
    perform pg_temp.check(not (v::text like '%"deck"%') and not (v::text like '%"pos"%') and (v->'shoe'->>'left')::int > 0, 'shoe counts shown, never the order');
    perform pg_temp.check(public.casino_bj_state()->'dealer'->'cards'->1 = 'null'::jsonb, 'state hides hole too');
    begin perform public.casino_bj_bet(100); raise exception 'FAIL: bet mid-hand';
    exception when raise_exception then if sqlerrm <> 'casino: bets are closed' then raise; end if; end;
    begin perform public.casino_leave('blackjack'); raise exception 'FAIL: left with money riding';
    exception when raise_exception then if sqlerrm <> 'casino: finish your hand first' then raise; end if; end;
  end if;
  if v->>'phase' = 'insurance' then
    perform pg_temp.check(v->'phase_ends_at' = 'null'::jsonb, 'solo insurance has no clock');
    v := public.casino_bj_act('no_insurance');
  end if;
  while v->>'phase' = 'playing' and i < 5 loop v := public.casino_bj_act('stand'); i := i + 1; end loop;
  perform pg_temp.check(v->>'phase' = 'betting' and (v->'can'->>'bet')::boolean, 'solo reopens betting at once');
  perform pg_temp.check(jsonb_array_length(v->'dealer'->'cards') >= 2 and not (v->'dealer'->'cards' @> '[null]'), 'hole shown after');
  perform pg_temp.check((v->>'balance')::bigint = b0 - 300 + (pg_temp.seat_of(v, 1)->>'payout')::bigint, 'solo balance');
  begin perform public.casino_bj_act('hit'); raise exception 'FAIL: act with no hand';
  exception when raise_exception then if sqlerrm <> 'casino: no hand in play' then raise; end if; end;
  begin perform public.casino_bj_bet(0); raise exception 'FAIL: zero bet';
  exception when raise_exception then if sqlerrm not like 'casino: bets are 1%' then raise; end if; end;
  begin perform public.casino_bj_bet((v->>'balance')::bigint + 1); raise exception 'FAIL: overdraw';
  exception when raise_exception then if sqlerrm <> 'casino: not enough Picky Bucks' then raise; end if; end;
  perform pg_temp.check(public.casino_bj_state() = v, 'refused bets changed nothing');
end $$;
reset role;
select pg_temp.check((select count(distinct (x)::int) = 312 and min((x)::int) = 0 and max((x)::int) = 311
  from public.casino_tables t, jsonb_array_elements_text(t.state->'deck') x
  where t.id = (select max(id) from public.casino_tables where game = 'blackjack' and private)), 'shuffled shoe is 0..311 once each');
select pg_temp.leave('11111111-1111-1111-1111-111111111111');

-- ---------- can't double after a hit, can't split a non-pair, odd actions ----------
do $$
declare L uuid := pg_temp.u(1); v jsonb;
begin
  perform pg_temp.sit(L, true, null);
  v := public.casino_bj_place(L, 100, array[1, 9, 2, 7, 1, 9, 9]);       -- 2+3 vs T, hole 8
  perform pg_temp.check((v->'can'->>'split')::boolean = false and (v->'can'->>'double')::boolean, 'no split on 2+3, double ok');
  begin perform public.casino_bj_move(L, 'split'); raise exception 'FAIL: split a non-pair';
  exception when raise_exception then if sqlerrm <> 'casino: can''t split now' then raise; end if; end;
  v := public.casino_bj_move(L, 'hit');                                   -- 2+3+2 = 7
  perform pg_temp.check((v->'can'->>'double')::boolean = false, 'can.double false after hit');
  begin perform public.casino_bj_move(L, 'double'); raise exception 'FAIL: doubled three cards';
  exception when raise_exception then if sqlerrm <> 'casino: can''t double now' then raise; end if; end;
  begin perform public.casino_bj_move(L, 'surrender'); raise exception 'FAIL: surrendered';
  exception when raise_exception then if sqlerrm <> 'casino: can''t surrender now' then raise; end if; end;
  v := public.casino_bj_move(L, 'stand');                                  -- 7 vs 18
  perform pg_temp.check(pg_temp.seat_of(v, 1)->'hands'->0->>'result' = 'lose', 'stand 7 loses');
  perform pg_temp.leave(L);
end $$;

-- ---------- split limits (real rules 2026-12-12) ----------
-- Re-split a true pair up to 4 hands, then no more. Split aces take one card
-- each: no hit, no double, and A+K there is a 1:1 win, not 3:2.
do $$
declare L uuid := pg_temp.u(1); v jsonb; b0 bigint;
begin
  perform pg_temp.sit(L, true, null);
  -- 8+8 vs T, hole 8. Split: hand 1 draws 8 (8,8 again), the new hand 3.
  -- Re-split hand 1: it draws 8 again, the new hand 5. Re-split once more: 8 and 4. Four hands = the cap.
  b0 := pg_temp.bal(L);
  v := public.casino_bj_place(L, 100, array[7, 9, 20, 7, 33, 2, 46, 4, 59, 3, 1, 1, 1, 1]);
  v := public.casino_bj_move(L, 'split');
  perform pg_temp.check(pg_temp.seat_of(v, 1)->'hands'->0->'cards' = '[7, 33]'::jsonb
    and pg_temp.seat_of(v, 1)->'hands'->1->'cards' = '[20, 2]'::jsonb, 'split: hand 1 then hand 2 drew ' || (v->'seats')::text);
  perform pg_temp.check((v->'can'->>'split')::boolean, 're-split offered on 8,8 after a split');
  v := public.casino_bj_move(L, 'split');
  perform pg_temp.check(jsonb_array_length(pg_temp.seat_of(v, 1)->'hands') = 3
    and pg_temp.seat_of(v, 1)->'hands'->0->'cards' = '[7, 46]'::jsonb
    and pg_temp.seat_of(v, 1)->'hands'->1->'cards' = '[33, 4]'::jsonb
    and pg_temp.seat_of(v, 1)->'hands'->2->'cards' = '[20, 2]'::jsonb, 'new hand goes right after the one split');
  v := public.casino_bj_move(L, 'split');
  perform pg_temp.check(jsonb_array_length(pg_temp.seat_of(v, 1)->'hands') = 4
    and pg_temp.seat_of(v, 1)->'hands'->0->'cards' = '[7, 7]'::jsonb, 'third split, 8,8 again (shoe value 59 = card 7)');
  perform pg_temp.check((v->'can'->>'split')::boolean = false and (v->'can'->>'double')::boolean
    and (v->'can'->>'surrender')::boolean = false, 'cap of 4 hands; double after split ok; no surrender after a split');
  begin perform public.casino_bj_move(L, 'split'); raise exception 'FAIL: fifth hand';
  exception when raise_exception then if sqlerrm <> 'casino: can''t split now' then raise; end if; end;
  begin perform public.casino_bj_move(L, 'surrender'); raise exception 'FAIL: surrender after split';
  exception when raise_exception then if sqlerrm <> 'casino: can''t surrender now' then raise; end if; end;
  perform pg_temp.check(pg_temp.bal(L) = b0 - 400 and public.casino_riding(L) = 400, '4 hands = 400 riding');
  for i in 1 .. 4 loop v := public.casino_bj_move(L, 'stand'); end loop;
  -- dealer 18: 8,8 = 16 lose; 8,5 = 13 lose; 8,3 = 11 lose; 8,4 = 12 lose... all four stood under 18
  perform pg_temp.check(v->>'phase' = 'betting' and pg_temp.bal(L) = b0 - 400 and public.casino_riding(L) = 0, 'four hands settled once');
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = L and note->>'kind' = 'split'
                          and (note->>'table')::bigint = (v->>'table_id')::bigint and (note->>'hand')::int = (v->>'hand_no')::int) = 3, 'three split stakes');

  -- A+A vs T, hole 7; split draws K then 5: both hands done, nothing to act on
  b0 := pg_temp.bal(L);
  v := public.casino_bj_place(L, 100, array[0, 9, 13, 6, 12, 4]);
  perform pg_temp.check((v->'can'->>'split')::boolean and (v->'can'->>'surrender')::boolean, 'aces can split (or surrender)');
  v := public.casino_bj_move(L, 'split');
  perform pg_temp.check(pg_temp.seat_of(v, 1)->'hands'->0->>'result' = 'win'
    and (pg_temp.seat_of(v, 1)->'hands'->0->>'payout')::bigint = 200, 'split A+K is a 1:1 win, not a blackjack');
  perform pg_temp.check(pg_temp.seat_of(v, 1)->'hands'->1->>'result' = 'lose', 'split A+5 = 16 loses to 17');
  perform pg_temp.check(pg_temp.bal(L) = b0, 'split aces win + loss = even');
  begin perform public.casino_bj_move(L, 'hit'); raise exception 'FAIL: hit after split aces';
  exception when raise_exception then if sqlerrm <> 'casino: no hand in play' then raise; end if; end;
  perform pg_temp.leave(L);
end $$;

-- ---------- wallet can't cover a double or a split ----------
select public.casino_apply(pg_temp.u(2), 'test', -(pg_temp.bal(pg_temp.u(2)) - 150), null);   -- L2 at 150
do $$
declare L2 uuid := pg_temp.u(2); v jsonb; st jsonb; led bigint; sid bigint;
begin
  perform pg_temp.sit(L2, true, null);
  v := public.casino_bj_place(L2, 100, array[4, 9, 17, 7, 9, 9]);        -- 5+5 vs T, hole 8
  perform pg_temp.check((v->>'balance')::bigint = 50, 'L2 at 50 after bet');
  perform pg_temp.check(v->'can' = '{"bet": false, "hit": true, "stand": true, "double": false, "split": false, "surrender": true, "insurance": false, "no_insurance": false, "even_money": false}', 'cannot cover: ' || (v->'can')::text);
  select id, state into sid, st from public.casino_seats where user_id = L2 and game = 'blackjack' and left_at is null;
  select count(*) into led from public.casino_ledger where user_id = L2;
  begin perform public.casino_bj_move(L2, 'double'); raise exception 'FAIL: doubled without the chips';
  exception when raise_exception then if sqlerrm <> 'casino: not enough Picky Bucks' then raise; end if; end;
  begin perform public.casino_bj_move(L2, 'split'); raise exception 'FAIL: split without the chips';
  exception when raise_exception then if sqlerrm <> 'casino: not enough Picky Bucks' then raise; end if; end;
  perform pg_temp.check((select state from public.casino_seats where id = sid) = st, 'seat state unchanged');
  perform pg_temp.check((select riding from public.casino_seats where id = sid) = 100, 'riding unchanged');
  perform pg_temp.check(pg_temp.bal(L2) = 50, 'balance unchanged');
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = L2) = led, 'ledger unchanged');
  v := public.casino_bj_move(L2, 'hit');                                   -- 5+5+T = 20 vs 18
  v := public.casino_bj_move(L2, 'stand');
  perform pg_temp.check(pg_temp.seat_of(v, 1)->'hands'->0->>'result' = 'win' and (v->>'balance')::bigint = 250, 'L2 wins back to 250');
  perform pg_temp.leave(L2);
end $$;

-- ---------- a shared table: sit-outs, the 12 s bet clock, auto-stand, walk-away pay ----------
do $$
declare L uuid := pg_temp.u(1); L2 uuid := pg_temp.u(2); M uuid := pg_temp.u(3); tid bigint; v jsonb;
        bL bigint; bL2 bigint; bM bigint; sM bigint;
begin
  tid := pg_temp.new_table();
  perform pg_temp.sit(L, false, tid); perform pg_temp.sit(L2, false, tid); perform pg_temp.sit(M, false, tid);
  bL := pg_temp.bal(L); bL2 := pg_temp.bal(L2); bM := pg_temp.bal(M);
  -- L: T,9 = 19   L2: T,8 = 18   dealer T,7 = 17. M never bets.
  v := public.casino_bj_place(L, 100, array[9, 9, 9, 8, 7, 6, 4, 4]);
  v := public.casino_bj_place(L2, 100, array[9, 9, 9, 8, 7, 6, 4, 4]);
  perform pg_temp.check(v->>'phase' = 'betting' and (v->>'phase_ends_at')::timestamptz > now() + interval '10 seconds', 'waits on M, 12 s clock');
  perform public.casino_bj_tick(tid, array[9, 9, 9, 8, 7, 6, 4, 4]);
  perform pg_temp.check((select phase from public.casino_tables where id = tid) = 'betting', 'still betting inside 12 s');
  perform pg_temp.age(tid, 13);
  perform public.casino_bj_tick(tid, array[9, 9, 9, 8, 7, 6, 4, 4]);
  v := public.casino_bj_view(tid, M);
  perform pg_temp.check(v->>'phase' = 'playing' and (v->>'hand_no')::int = 1, 'dealt after 12 s without M');
  perform pg_temp.check(pg_temp.seat_of(v, 3)->'hands' = '[]' and (pg_temp.seat_of(v, 3)->>'bet')::int = 0, 'M sits out');
  perform pg_temp.check(pg_temp.seat_of(v, 1)->'hands'->0->'cards' = '[9, 8]' and pg_temp.seat_of(v, 2)->'hands'->0->'cards' = '[9, 7]',
    'other players cards are public ' || (v->'seats')::text);
  perform pg_temp.check(v->'can' = '{"bet": false, "hit": false, "stand": false, "double": false, "split": false, "surrender": false, "insurance": false, "no_insurance": false, "even_money": false}', 'M can do nothing');
  begin perform public.casino_bj_move(M, 'hit'); raise exception 'FAIL: M acted';
  exception when raise_exception then if sqlerrm <> 'casino: no hand in play' then raise; end if; end;
  begin perform public.casino_bj_place(M, 100); raise exception 'FAIL: M bet mid-hand';
  exception when raise_exception then if sqlerrm <> 'casino: bets are closed' then raise; end if; end;
  -- L stands; L2 walks away (stops calling).
  v := public.casino_bj_move(L, 'stand');
  perform pg_temp.check(v->>'phase' = 'playing' and (pg_temp.seat_of(v, 2)->>'active')::int = 0, 'waiting on L2');
  perform pg_temp.check((v->>'phase_ends_at')::timestamptz > now(), 'act clock shown');
  perform casino_test.as_user(L2);
  begin perform public.casino_leave('blackjack'); raise exception 'FAIL: L2 left mid-hand';
  exception when raise_exception then if sqlerrm <> 'casino: finish your hand first' then raise; end if; end;
  perform public.casino_bj_tick(tid);
  perform pg_temp.check((select phase from public.casino_tables where id = tid) = 'playing', 'no auto-stand inside 20 s');
  perform pg_temp.age(tid, 30);   -- the deal (8 s with three seats and a fresh shoe), then 20
  perform casino_test.as_user(L);
  v := public.casino_bj_state();                                            -- L's poll ticks the table
  perform pg_temp.check(v->>'phase' = 'done', 'L2 auto-stood, hand settled: ' || (v->>'phase'));
  perform pg_temp.check(pg_temp.seat_of(v, 2)->'hands'->0->>'result' = 'win' and pg_temp.seat_of(v, 1)->'hands'->0->>'result' = 'win',
    'both win vs 17');
  perform pg_temp.check(pg_temp.bal(L2) = bL2 + 100 and pg_temp.bal(L) = bL + 100 and pg_temp.bal(M) = bM, 'walk-away L2 paid, M untouched');
  perform pg_temp.check((v->>'phase_ends_at')::timestamptz > now(), 'results clock');
  perform pg_temp.check(not (v->'dealer'->'cards' @> '[null]'), 'hole shown in done');
  -- 4 s later, betting again. M idle 90 s with nothing riding is stood up.
  perform pg_temp.age(tid, 5);
  update public.casino_seats set last_seen = now() - interval '91 seconds' where user_id = M and left_at is null;
  select id into sM from public.casino_seats where user_id = M and left_at is null;
  v := public.casino_bj_state();
  perform pg_temp.check(v->>'phase' = 'betting' and (v->'can'->>'bet')::boolean, 'back to betting after 4 s');
  perform pg_temp.check(jsonb_array_length(v->'seats') = 2 and (select left_at is not null from public.casino_seats where id = sM), 'idle M stood up');
  perform pg_temp.check(pg_temp.seat_of(v, 2)->'hands'->0->>'result' = 'win', 'last results still visible while betting');
  -- L2 idle too but L2 had money riding until the settle: L2 is stood up only after 90 s of nothing riding.
  perform pg_temp.leave(L); perform pg_temp.leave(L2);
end $$;

-- ---------- live tables: seat order, one clock per turn, last moves, stacks, net ----------
do $$
declare L uuid := pg_temp.u(1); L2 uuid := pg_temp.u(2); M uuid := pg_temp.u(3); tid bigint; v jsonb; d int[];
begin
  tid := pg_temp.new_table();
  perform pg_temp.sit(L, false, tid); perform pg_temp.sit(L2, false, tid); perform pg_temp.sit(M, false, tid);
  -- L: T,9 = 19   L2: T,8 = 18   M: 5,6 = 11 (doubles into a T)   dealer T,7 = 17
  d := array[9, 9, 4, 9, 8, 7, 5, 6, 9, 1, 2, 3];
  v := public.casino_bj_place(L, 100, d);
  perform pg_temp.check((pg_temp.seat_of(v, 1)->>'locked')::boolean and not (pg_temp.seat_of(v, 2)->>'locked')::boolean,
    'L locked in, L2 still betting: ' || (v->'seats')::text);
  perform pg_temp.check((pg_temp.seat_of(v, 2)->>'stack')::bigint = pg_temp.bal(L2) and (pg_temp.seat_of(v, 1)->>'stack')::bigint = pg_temp.bal(L),
    'every seat shows its chip stack');
  perform pg_temp.check((v->>'bet_secs')::int = 12 and v->>'server_now' is not null, 'bet clock + server time');
  v := public.casino_bj_place(L2, 100, d);
  v := public.casino_bj_place(M, 100, d);
  v := public.casino_bj_view(tid, L2);
  perform pg_temp.check(v->>'phase' = 'playing' and (v->>'turn_seat')::int = 1 and (pg_temp.seat_of(v, 1)->>'turn')::boolean,
    'seat 1 acts first: ' || v::text);
  perform pg_temp.check(not (v->'can'->>'hit')::boolean and not (v->'can'->>'stand')::boolean, 'L2 waits: no buttons');
  perform pg_temp.check((v->>'turn_ends_at')::timestamptz > now() + interval '15 seconds' and (v->>'turn_secs')::int = 20, 'turn clock');
  begin perform public.casino_bj_move(L2, 'hit'); raise exception 'FAIL: L2 jumped the queue';
  exception when raise_exception then if sqlerrm <> 'casino: wait for your turn' then raise; end if; end;
  perform pg_temp.check((select (state->'hands'->0->'cards') from public.casino_seats where user_id = L2 and left_at is null) = '[9, 7]',
    'refused move drew nothing');
  v := public.casino_bj_move(L, 'stand');
  perform pg_temp.check((v->>'turn_seat')::int = 2 and pg_temp.seat_of(v, 1)->'last_act'->>'a' = 'stand'
    and (pg_temp.seat_of(v, 1)->'last_act'->>'n')::int = 1, 'L stood, L2 up: ' || v::text);
  -- L2 walks away: after 20 s the clock stands L2 and M gets a fresh 20 s
  perform pg_temp.age(tid, 30);   -- the deal (8 s with three seats and a fresh shoe), then 20
  perform public.casino_bj_tick(tid);
  v := public.casino_bj_view(tid, M);
  perform pg_temp.check(v->>'phase' = 'playing' and (v->>'turn_seat')::int = 3, 'M up after L2 timed out: ' || v::text);
  perform pg_temp.check(pg_temp.seat_of(v, 2)->'last_act'->>'a' = 'timeout', 'L2 timeout shows');
  perform pg_temp.check((v->>'turn_ends_at')::timestamptz >= now() + interval '19 seconds', 'M gets a full clock');
  perform pg_temp.check((v->'can'->>'double')::boolean, 'M can double');
  v := public.casino_bj_move(M, 'double');
  perform pg_temp.check(v->>'phase' = 'done', 'settled after the last seat');
  perform pg_temp.check(pg_temp.seat_of(v, 3)->'last_act'->>'a' = 'double' and (pg_temp.seat_of(v, 3)->'last_act'->>'amt')::int = 100, 'double 100 shows');
  perform pg_temp.check((pg_temp.seat_of(v, 1)->>'net')::int = 100 and (pg_temp.seat_of(v, 2)->>'net')::int = 100
    and (pg_temp.seat_of(v, 3)->>'net')::int = 200, 'net per seat: ' || (v->'seats')::text);
  perform pg_temp.check(v->'turn_seat' = 'null'::jsonb, 'nobody acting once settled');
  perform pg_temp.age(tid, 5);
  perform public.casino_bj_tick(tid);
  v := public.casino_bj_place(L, 100, d);
  perform pg_temp.check(pg_temp.seat_of(v, 1)->'last_act' = 'null'::jsonb and pg_temp.seat_of(v, 1)->'net' = 'null'::jsonb,
    'a new bet clears the last move');
  perform pg_temp.age(tid, 13);
  perform public.casino_bj_tick(tid);
  v := public.casino_bj_move(L, 'stand');
  perform pg_temp.leave(L); perform pg_temp.leave(L2); perform pg_temp.leave(M);
end $$;

-- ---------- public RPCs at a shared table: join, bet, act as two users ----------
-- (the vector tables above are empty but still showing results; let their 4 s run out)
update public.casino_tables set phase_at = phase_at - interval '10 seconds' where game = 'blackjack';
set role authenticated;
do $$
declare t1 bigint; t2 bigint; v jsonb; i int := 0; h0 int;
begin
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
  t1 := (public.casino_sit('blackjack')->>'table_id')::bigint;
  perform casino_test.as_user('44444444-4444-4444-4444-444444444444');
  t2 := (public.casino_sit('blackjack')->>'table_id')::bigint;
  perform pg_temp.check(t1 = t2, 'second loser joins the busy table');
  v := public.casino_bj_bet(100);
  perform pg_temp.check(v->>'phase' = 'betting' and jsonb_array_length(v->'seats') = 2, 'waits for L');
  h0 := (v->>'hand_no')::int;
  perform pg_temp.check((pg_temp.seat_of(v, 2)->>'me')::boolean and (pg_temp.seat_of(v, 2)->>'bet')::int = 100, 'my bet shows');
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
  v := public.casino_bj_bet(100);
  perform pg_temp.check((v->>'hand_no')::int = h0 + 1 and v->>'phase' in ('playing', 'insurance', 'done'), 'L completes the table, dealt');
  -- both decline insurance (an ace up) and stand until the hand is over
  while v->>'phase' in ('playing', 'insurance') and i < 10 loop
    perform casino_test.as_user(case when i % 2 = 0 then '11111111-1111-1111-1111-111111111111'::uuid else '44444444-4444-4444-4444-444444444444'::uuid end);
    v := public.casino_bj_state();
    if (v->'can'->>'stand')::boolean then v := public.casino_bj_act('stand');
    elsif (v->'can'->>'no_insurance')::boolean then v := public.casino_bj_act('no_insurance'); end if;
    i := i + 1;
  end loop;
  perform pg_temp.check(v->>'phase' = 'done', 'shared hand settled');
  -- The client can't touch the internals or the tables.
  begin perform public.casino_bj_tick(t1); raise exception 'FAIL: client ticked';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_bj_deal_internal(t1, array[0, 9, 12, 6]); raise exception 'FAIL: client dealt';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_bj_place('11111111-1111-1111-1111-111111111111', 100, array[0, 9, 12, 6]); raise exception 'FAIL: client placed';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_bj_move('11111111-1111-1111-1111-111111111111', 'hit'); raise exception 'FAIL: client moved';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_bj_view(t1, '11111111-1111-1111-1111-111111111111'); raise exception 'FAIL: client viewed';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_bj_finish_table(t1); raise exception 'FAIL: client finished';
  exception when insufficient_privilege then null; end;
  begin perform public.casino_bj_settle_hand(array[0, 9], 100, false, array[9, 6]); raise exception 'FAIL: client settled';
  exception when insufficient_privilege then null; end;
  begin perform * from public.casino_tables; raise exception 'FAIL: client read tables';
  exception when insufficient_privilege then null; end;
  begin perform * from public.casino_seats; raise exception 'FAIL: client read seats';
  exception when insufficient_privilege then null; end;
end $$;

-- No-team user turned away; commissioner allowed in; anon can't call.
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
do $$ begin perform public.casino_bj_state(); raise exception 'FAIL: N state';
exception when raise_exception then if sqlerrm <> 'casino: league members only' then raise; end if; end $$;
do $$ begin perform public.casino_bj_bet(100); raise exception 'FAIL: N bet';
exception when raise_exception then if sqlerrm <> 'casino: league members only' then raise; end if; end $$;
do $$ begin perform public.casino_bj_act('hit'); raise exception 'FAIL: N act';
exception when raise_exception then if sqlerrm <> 'casino: league members only' then raise; end if; end $$;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.check(public.casino_bj_state()->'table' = 'null'::jsonb, 'commissioner gets in');
reset role;
set role anon;
select casino_test.as_user(null);
do $$ begin perform public.casino_bj_bet(100); raise exception 'FAIL: anon bet';
exception when insufficient_privilege then null; end $$;
reset role;

-- Books balance: every wallet equals the sum of its ledger; nothing left riding.
select pg_temp.check(not exists (
  select 1 from public.casino_wallets w
   where w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), 'wallets = ledger sums');
select pg_temp.check(not exists (select 1 from public.casino_seats where game = 'blackjack' and riding <> 0), 'nothing riding anywhere');
select 'blackjack: all passed';

-- ---------- split needs the same RANK, not just the same value (Charlie 2026-12-12) ----------
-- K-J and 10-J are refused by the server (the split hands here aren't pairs, so a second split is refused; re-splits: bj_resplit.test.sql); K-K and 8-8 split.
do $$
declare u uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; d int[];
begin
  perform casino_test.as_user(u);
  perform public.casino_apply(u, 'test', 5000, null);
  perform public.casino_leave('blackjack');
  perform public.casino_sit('blackjack', true);
  foreach d slice 1 in array array[[12, 9, 10, 7], [9, 9, 10, 7]] loop     -- K-J, 10-J vs dealer 17
    v := public.casino_bj_place(u, 100, d || array[1, 2, 3, 4]);
    perform pg_temp.check(not coalesce((v->'you'->'can'->>'split')::boolean, false) and v::text not like '%"split": true%',
                          'split not offered for ' || d::text || ': ' || v::text);
    begin perform public.casino_bj_move(u, 'split'); raise exception 'FAIL: split % allowed', d;
    exception when raise_exception then if sqlerrm not like 'casino: can''t split%' then raise; end if; end;
    perform public.casino_bj_move(u, 'stand');
  end loop;
  foreach d slice 1 in array array[[12, 9, 25, 7], [7, 9, 20, 7]] loop     -- K-K, 8-8
    v := public.casino_bj_place(u, 100, d || array[1, 2, 3, 4, 5, 6]);
    v := public.casino_bj_move(u, 'split');
    perform pg_temp.check(v::text like '%"split": true%' or v::text like '%"hands": [{%}, {%', 'split ' || d::text || ': ' || v::text);
    begin perform public.casino_bj_move(u, 'split'); raise exception 'FAIL: re-split % allowed', d;
    exception when raise_exception then if sqlerrm not like 'casino: can''t split%' and sqlerrm not like 'casino:%' then raise; end if; end;
    while public.casino_riding(u) > 0 loop perform public.casino_bj_move(u, 'stand'); end loop;
  end loop;
  perform public.casino_leave('blackjack');
end $$;
