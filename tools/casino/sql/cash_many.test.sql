-- Several cash outs at once (20261225040000_casino_cash_many.sql). Run: tools/casino/run.sh cash_many
-- The rule: a bet cashed out with others ends exactly as it would have alone. Player 1 sends lists, player 2 holds the same
-- bets and cashes them out one by one; their tickets have to end the same way, to the Buck.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select (repeat(n::text, 8) || '-' || repeat(n::text, 4) || '-' || repeat(n::text, 4) || '-' || repeat(n::text, 4) || '-' || repeat(n::text, 12))::uuid $$;
create or replace function pg_temp.fails(n int, p jsonb, want text) returns void language plpgsql as $$
begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; perform public.casino_cash_many(p); raise exception 'FAIL: no error';
exception when others then if sqlerrm like 'FAIL:%' or sqlerrm not like '%' || want || '%' then raise exception 'FAIL: got "%", wanted "%"', sqlerrm, want; end if; reset role; end $$;
create or replace function pg_temp.bal(n int) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = pg_temp.u(n) $$;
create or replace function pg_temp.ticket(n int, stake_ bigint, game int, px int, game2 int default null) returns bigint language plpgsql as $$
declare tid bigint := nextval('public.casino_sports_tickets_id_seq'); g int;
begin
  perform public.casino_apply(pg_temp.u(n), 'sportsbook', -stake_, jsonb_build_object('ticket', tid));
  insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at) values (tid, pg_temp.u(n), gen_random_uuid(), stake_,
    public.casino_sports_payout(stake_, case when game2 is null then array[px] else array[px, px] end), now() - interval '1 second');
  foreach g in array array_remove(array[game, game2], null) loop
    insert into public.casino_sports_legs (ticket_id, game_id, market, pick, price, kickoff, home_id, away_id)
      select tid, g, 'ml', 'home', px, s.start_at, s.home_id, s.away_id from public.casino_sports_games s where s.id = g;
  end loop;
  return tid;
end $$;
create or replace function pg_temp.push(variadic rows jsonb[] default '{}') returns jsonb language sql as $$ select public.casino_cash_push(jsonb_build_object('rows', to_jsonb(rows))) $$;
create or replace function pg_temp.row(g int, win numeric, why text default null, hs int default 14, a_s int default 7) returns jsonb language sql as $$
  select jsonb_build_object('g', g::text, 'm', 'ml', 'p', 'home', 'l', null, 'age', 200, 'win', win, 'safe', win, 'why', why, 'home_id', 'h' || g, 'home', hs, 'away', a_s) $$;
create or replace function pg_temp.pass(s int) returns void language sql as $$
  update public.casino_cash_asks set asked_at = asked_at - make_interval(secs => s) where decided_at is null; update public.casino_cash_prices set at = at - make_interval(secs => s);
  update public.casino_mkt_asks set asked_at = asked_at - make_interval(secs => s) where decided_at is null; update public.casino_mkt_prices set at = at - make_interval(secs => s); $$;
create or replace function pg_temp.offer(t bigint) returns bigint language sql as $$ select offer from public.casino_cash_value(t, clock_timestamp()) $$;
create or replace function pg_temp.many(n int, p jsonb) returns jsonb language plpgsql as $$ declare r jsonb;
begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; r := public.casino_cash_many(p); reset role; return r; end $$;
create or replace function pg_temp.state(n int, keys uuid[], look bigint[] default null) returns jsonb language plpgsql as $$ declare r jsonb;
begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; r := public.casino_cash_many_state(keys, look); reset role; return r; end $$;
create or replace function pg_temp.one(n int, t bigint, amt bigint) returns jsonb language plpgsql as $$ declare r jsonb;
begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; r := public.casino_cash_out(t, amt, gen_random_uuid()); reset role; return r; end $$;
create or replace function pg_temp.sell(n int, t bigint, amt bigint, k uuid default gen_random_uuid()) returns jsonb language plpgsql as $$ declare r jsonb;
begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; r := public.casino_mkt_sell(t, amt, k); reset role; return r; end $$;
create or replace function pg_temp.item(t bigint, amt bigint, k uuid default gen_random_uuid(), board boolean default false) returns jsonb language sql as $$ select jsonb_build_object('ticket', t, 'amount', amt, 'key', k, 'board', board) $$;
create or replace function pg_temp.status(t bigint) returns text language sql as $$ select status || ' ' || payout from public.casino_sports_tickets where id = t $$;
create or replace function pg_temp.exact(what text) returns void language plpgsql as $$ begin
  perform pg_temp.check(not exists (select 1 from public.casino_wallets w where w.balance <> (select sum(delta) from public.casino_ledger l where l.user_id = w.user_id)), what || ': wallet = ledger');
  perform pg_temp.check(not exists (select 1 from public.casino_ledger where game = 'sportsbook' and delta > 0 group by note->>'ticket' having count(*) > 1), what || ': one payout a ticket');
  perform pg_temp.eq((public.casino_cash_health()->>'wrong')::int, 0, what || ': health');
  perform pg_temp.check(not exists (select 1 from public.casino_cash_asks where outcome = 'paid' and amount >= worth), what || ': always less than it was worth'); end $$;

do $$ declare n int; begin for n in 1..2 loop perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; perform public.casino_enter(); reset role;
  perform public.casino_apply(pg_temp.u(n), 'test', 5000000, '{}'); end loop; end $$;
update public.casino_sports_cfg set enabled = true, live_enabled = true where id;
insert into public.casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, read_at)
select i, case when i % 2 = 0 then 'nfl' else 'nba' end, current_date, now() - interval '1 hour', 'in', 'h' || i, 'a' || i, 'Home' || i, 'Away' || i, 'H' || i, 'A' || i, 14, 7, now() from generate_series(1, 20) i;

-- ---------- the switch
select pg_temp.ticket(1, 1000, 1, 100) as a, pg_temp.ticket(1, 2000, 2, 100) as b, pg_temp.ticket(1, 3000, 3, 100) as c, pg_temp.ticket(1, 4000, 4, 100) as d, pg_temp.ticket(2, 1000, 1, 100) as other \gset
select pg_temp.push(pg_temp.row(1, .6), pg_temp.row(2, .6), pg_temp.row(3, .6), pg_temp.row(4, null, 'just scored'));
select pg_temp.eq(pg_temp.many(1, jsonb_build_array(pg_temp.item(:a, 1160))) #>> '{rows,0,why}', 'off', 'off until cash out is on');
update public.casino_cash_cfg set enabled = true where id;

-- ---------- a mix: two fine, one paused, one asking too much, one somebody else's, one nonsense. Each gets its own answer, in order.
select gen_random_uuid() as k1, gen_random_uuid() as k2, gen_random_uuid() as k3, pg_temp.bal(1) as m0, pg_temp.offer(:a) as oa, pg_temp.offer(:b) as ob, pg_temp.offer(:c) as oc \gset
select jsonb_build_array(pg_temp.item(:a, :oa, :'k1'), pg_temp.item(:b, :ob, :'k2'), pg_temp.item(:d, 4000), pg_temp.item(:c, :oc + 500, :'k3'), pg_temp.item(:other, 1160), '{"ticket": "x", "amount": 5, "key": "x"}') as p \gset
select pg_temp.many(1, :'p') as r \gset
select pg_temp.eq((:'r'::jsonb #>> '{rows,0,ask,amount}')::bigint, :oa::bigint, 'one is asked'); select pg_temp.eq((:'r'::jsonb #>> '{rows,1,ask,amount}')::bigint, :ob::bigint, 'two is asked');
select pg_temp.eq(:'r'::jsonb #>> '{rows,2,why}', 'just scored', 'paused says so'); select pg_temp.eq(:'r'::jsonb #>> '{rows,3,why}', 'moved', 'more than it pays: no');
select pg_temp.eq(:'r'::jsonb #>> '{rows,4,error}', 'no such bet', 'not somebody else''s'); select pg_temp.check((:'r'::jsonb #>> '{rows,5,ok}') = 'false', 'nonsense stops nobody');
select pg_temp.eq((select count(distinct asked_at) from public.casino_cash_asks where outcome is null and user_id = pg_temp.u(1))::int, 2, 'both wait');
select pg_temp.eq(pg_temp.bal(1), :m0::bigint, 'nothing moves while they wait');
-- the same list again, and another phone with keys of its own: still two asks
select pg_temp.many(1, :'p'); select pg_temp.many(1, jsonb_build_array(pg_temp.item(:a, 1000), pg_temp.item(:b, 1000)));
select pg_temp.eq((select count(*) from public.casino_cash_asks)::int, 2, 'a double tap, a lost answer, two phones: the same two');
select pg_temp.eq(pg_temp.many(1, jsonb_build_array(pg_temp.item(:b, 1000))) #>> '{rows,0,ask,key}', :'k2', 'the other phone follows the first one''s');
-- no way to pull one back: whatever they send, the losing one is decided on its own price and stays
select pg_temp.push(pg_temp.row(1, .6), pg_temp.row(2, .6)); select pg_temp.eq(pg_temp.status(:a), 'open 0', 'not before the wait');
select pg_temp.pass(9); select pg_temp.push(pg_temp.row(1, .6), pg_temp.row(2, .3));
select pg_temp.eq(pg_temp.status(:a), 'cashed ' || :oa, 'one paid'); select pg_temp.eq(pg_temp.status(:b), 'open 0', 'the one that fell stays on');
select pg_temp.eq(pg_temp.bal(1), (:m0 + :oa)::bigint, 'to the Buck');
select pg_temp.eq((select jsonb_object_agg(x->>'key', x->>'outcome') from jsonb_array_elements(pg_temp.state(1, array[:'k1', :'k2']::uuid[])->'asks') x), jsonb_build_object(:'k1', 'paid', :'k2', 'moved'), 'and the page hears about both');
select pg_temp.eq(jsonb_array_length(pg_temp.state(2, array[:'k1', :'k2']::uuid[])->'asks'), 0, 'nobody else does');
select pg_temp.eq(pg_temp.many(1, :'p') #>> '{rows,0,ask,outcome}', 'paid', 'an old list sent again pays nothing'); select pg_temp.eq(pg_temp.bal(1), (:m0 + :oa)::bigint, 'nothing');
-- switched off while they wait, and a lost answer sent again after that still says what happened
select pg_temp.push(pg_temp.row(2, .6), pg_temp.row(3, .6)); select pg_temp.many(1, jsonb_build_array(pg_temp.item(:b, 1000, :'k3'), pg_temp.item(:c, 1000)));
update public.casino_cash_cfg set enabled = false where id; select pg_temp.pass(9); select pg_temp.push(pg_temp.row(2, .6), pg_temp.row(3, .6));
select pg_temp.eq(pg_temp.status(:b) || pg_temp.status(:c), 'open 0open 0', 'off means off for all of them'); select pg_temp.eq(pg_temp.many(1, jsonb_build_array(pg_temp.item(:b, 1000, :'k3'))) #>> '{rows,0,ask,outcome}', 'paused', 'and an old key still gets its answer');
update public.casino_cash_cfg set enabled = true where id;
-- the same ticket twice in one list
select pg_temp.push(pg_temp.row(3, .6)); select pg_temp.bal(1) as m1, pg_temp.offer(:c) as oc \gset
select pg_temp.many(1, jsonb_build_array(pg_temp.item(:c, :oc), pg_temp.item(:c, :oc))); select pg_temp.pass(9); select pg_temp.push(pg_temp.row(3, .6));
select pg_temp.eq(pg_temp.bal(1), (:m1 + :oc)::bigint, 'twice in the list, paid once');
select pg_temp.fails(1, '[]', 'pick 1 to 60'); select pg_temp.fails(1, '{}', 'missing'); select pg_temp.fails(1, (select jsonb_agg(pg_temp.item(i, 5)) from generate_series(1, 61) i), 'pick 1 to 60');
select pg_temp.exact('the mix');
update public.casino_sports_tickets set status = 'refunded' where status = 'open';

-- ---------- with others or alone, the same end: 12 rounds of 20 bets, prices going anywhere during the wait, twins held by two players
do $$
declare i int; j int; g int; p numeric[]; q numeric[]; s bigint[]; rows jsonb[]; a bigint[]; b bigint[]; list jsonb; t1 bigint; t2 bigint; paid int := 0; stay int := 0; w text; x bigint; st text; g2 int;
begin
  perform setseed(0.24);
  for i in 1..12 loop
    a := '{}'; b := '{}'; rows := '{}'; list := '[]';
    for g in 1..20 loop p[g] := round((0.08 + random() * 0.84)::numeric, 3); rows := rows || pg_temp.row(g, p[g]); end loop;
    for g in 1..20 loop
      x := 1 + floor(10 ^ (random() * 4.5))::bigint; g2 := case when random() < 0.3 then 1 + g % 20 end;
      a := a || pg_temp.ticket(1, x, g, public.casino_sports_american(p[g]), g2); b := b || pg_temp.ticket(2, x, g, public.casino_sports_american(p[g]), g2);
    end loop;
    perform pg_temp.push(variadic rows);
    for j in 1..20 loop
      x := pg_temp.offer(a[j]); continue when x is null;
      list := list || pg_temp.item(a[j], x); perform pg_temp.one(2, b[j], x);
    end loop;
    perform pg_temp.many(1, list); perform pg_temp.pass(9);
    rows := '{}';
    for g in 1..20 loop
      w := case when random() < 0.1 then 'just scored' end;
      rows := rows || pg_temp.row(g, case when w is null then least(0.97, greatest(0.02, p[g] + (random() - 0.55) * 0.05))::numeric end, w, case when random() < 0.1 then 21 else 14 end);
    end loop;
    perform pg_temp.push(variadic rows);
    for j in 1..20 loop
      st := pg_temp.status(a[j]); if st <> pg_temp.status(b[j]) then raise exception 'FAIL: with others %, alone %', st, pg_temp.status(b[j]); end if;
      if st like 'cashed%' then paid := paid + 1; else stay := stay + 1; end if;
    end loop;
    perform pg_temp.check(not exists (select 1 from public.casino_cash_asks where decided_at is null), 'all decided in one push');
    update public.casino_sports_tickets set status = 'refunded' where status = 'open';
  end loop;
  perform pg_temp.check(paid > 60 and stay > 60, 'a real mix: ' || paid || ' paid, ' || stay || ' stayed');
  raise notice '% paid, % stayed on, the same as alone', paid, stay;
end $$;
select pg_temp.exact('twins');

-- ---------- the big board: several tickets wait side by side, each on its own price; bets there are still one at a time
update public.casino_mkt_cfg set enabled = true;
insert into public.casino_mkt_cats (key, label, sort, active) values ('zz', 'zz', 99, true) on conflict do nothing;
select public.casino_mkt_push(jsonb_build_object('done', '{"catalog": "t"}'::jsonb, 'catalog', (select jsonb_agg(jsonb_build_object('id', 'q' || i, 'event', 'E' || i, 'title', 'Event ' || i, 'cat', 'zz', 'rank', 1, 'cond', 'c' || i, 'token', 't' || i,
  'question', 'Q' || i, 'label', '', 'side0', 'Yes', 'side1', 'No', 'rule', 'r', 'ends', now() + interval '40 days', 'starts', null, 'order', 1, 'one', false)) from generate_series(1, 4) i)));
create or replace function pg_temp.px(variadic b numeric[]) returns void language sql as $$ select public.casino_mkt_push(jsonb_build_object('note', 't', 'prices', (select jsonb_agg(jsonb_build_object('id', 'q' || i, 'age', 0, 'bid', b[i], 'ask', b[i] + .01, 'listed', true)) from generate_subscripts(b, 1) i))) $$;
create or replace function pg_temp.board(i int) returns bigint language sql as $$
  insert into public.casino_mkt_tickets (id, user_id, key, event_id, market_id, side, price, mid, stake, pays, worth, placed_at, title, question, label, side_name, rule, ends, cond, token)
  values (nextval('public.casino_mkt_tickets_id_seq'), pg_temp.u(1), gen_random_uuid(), 'E' || i, 'q' || i, 0, 100, .5, 1000, 2000, 1000, now(), 'Event', 'Q', '', 'Yes', 'r', now() + interval '40 days', 'c' || i, 't' || i) returning id $$;
select pg_temp.px(.50, .50, .50, .50); select pg_temp.board(1) as q1 \gset
select pg_temp.board(2) as q2 \gset
select pg_temp.board(3) as q3 \gset
select pg_temp.ticket(1, 1000, 5, 100) as s1 \gset
select pg_temp.push(pg_temp.row(5, .6)); select pg_temp.bal(1) as m2, gen_random_uuid() as b1, gen_random_uuid() as b2, gen_random_uuid() as b3, gen_random_uuid() as b4 \gset
select pg_temp.many(1, jsonb_build_array(pg_temp.item(:q1, 960, :'b1', true), pg_temp.item(:s1, 1100, :'b4'), pg_temp.item(:q2, 960, :'b2', true), pg_temp.item(:q3, 1500, :'b3', true))) as r \gset
select pg_temp.eq(:'r'::jsonb #>> '{rows,0,ok}', 'true', 'the first'); select pg_temp.eq(:'r'::jsonb #>> '{rows,1,ok}', 'true', 'a game between them'); select pg_temp.eq(:'r'::jsonb #>> '{rows,2,ok}', 'true', 'the second');
select pg_temp.eq((:'r'::jsonb #>> '{rows,3,value}')::int, 960, 'a made-up amount is refused');
select pg_temp.eq(pg_temp.sell(1, :q1, 960) #>> '{ask,key}', :'b1', 'the other phone, alone: the same ask');
do $$ begin perform casino_test.as_user(pg_temp.u(1)); set local role authenticated; perform public.casino_mkt_bet('q4', 0, -108, 100, gen_random_uuid()); raise exception 'FAIL: a bet went in beside them';
  exception when others then if sqlerrm not like '%One at a time%' then raise; end if; end $$;
select pg_temp.pass(9); select pg_temp.push(pg_temp.row(5, .6)); select pg_temp.px(.50, .46, .50, .50);
select pg_temp.eq((select string_agg(status || ' ' || payout, ', ' order by id) from public.casino_mkt_tickets), 'sold 960, open 0, open 0', 'each on its own price');
select pg_temp.check(pg_temp.status(:s1) like 'cashed%', 'and the game beside them');
select pg_temp.eq(pg_temp.bal(1), (:m2 + 960 + (select payout from public.casino_sports_tickets where id = :s1))::bigint, 'to the Buck');
select pg_temp.eq((select jsonb_object_agg(x->>'key', x->>'outcome') from jsonb_array_elements(pg_temp.state(1, array[:'b1', :'b2', :'b4']::uuid[], array[:q3])->'asks') x), jsonb_build_object(:'b1', 'done', :'b2', 'moved', :'b4', 'paid'), 'one place to hear about all of them');
select pg_temp.check(exists (select 1 from public.casino_mkt_hot where key = 'm:q3') and not exists (select 1 from public.casino_mkt_hot where key = 'm:q2'), 'looking keeps those prices fresh');
select pg_temp.state(2, '{}', array[:q2]); select pg_temp.check(not exists (select 1 from public.casino_mkt_hot where key = 'm:q2'), 'only my own tickets');
-- a bet waiting there: a cash-out has to wait its turn, as before
select pg_temp.px(.50, .46, .50, .50);
do $$ declare px int := public.casino_sports_american(.53); begin perform casino_test.as_user(pg_temp.u(1)); set local role authenticated; perform public.casino_mkt_bet('q4', 0, px, 100, gen_random_uuid()); reset role; end $$;
select pg_temp.check((pg_temp.many(1, jsonb_build_array(pg_temp.item(:q3, 960, gen_random_uuid(), true))) #>> '{rows,0,error}') like 'One at a time%', 'not beside a bet');
select pg_temp.check(not has_function_privilege('anon', 'public.casino_cash_many(jsonb)', 'execute') and not has_function_privilege('anon', 'public.casino_cash_many_state(uuid[], bigint[])', 'execute')
  and not has_function_privilege('anon', 'public.casino_mkt_sell(bigint, bigint, uuid)', 'execute') and has_function_privilege('authenticated', 'public.casino_cash_many(jsonb)', 'execute'), 'players only');
select pg_temp.exact('the board');
