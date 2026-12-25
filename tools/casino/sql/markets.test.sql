-- The big board (20261224200000_casino_markets.sql). Run: tools/casino/run.sh markets
-- A pretend feed pushes questions, prices and results; "time passes" by making what's there older. Counted to the Buck.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select (repeat(n::text, 8) || '-' || repeat(n::text, 4) || '-' || repeat(n::text, 4) || '-' || repeat(n::text, 4) || '-' || repeat(n::text, 12))::uuid $$;
create or replace function pg_temp.bal(n int default 1) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = pg_temp.u(n) $$;
-- the feed
create or replace function pg_temp.q(i text, ev text, x jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', i, 'event', ev, 'title', 'Event ' || ev, 'cat', 'sports', 'rank', 100, 'cond', 'c' || i, 'token', 't' || i, 'question', 'Question ' || i || '?', 'label', 'Team ' || i,
    'side0', 'Yes', 'side1', 'No', 'rule', 'Pays if ' || i || ' happens.', 'ends', now() + interval '40 days', 'starts', null, 'order', 1, 'one', true) || x $$;
create or replace function pg_temp.cat(variadic qs jsonb[]) returns jsonb language sql as $$ select public.casino_mkt_push(jsonb_build_object('catalog', to_jsonb(qs), 'done', '{"catalog": "t"}'::jsonb)) $$;
create or replace function pg_temp.px(i text, b numeric, a numeric, x jsonb default '{}') returns jsonb language sql as $$ select public.casino_mkt_push(jsonb_build_object('note', 't', 'prices', jsonb_build_array(jsonb_build_object('id', i, 'age', 0, 'bid', b, 'ask', a, 'listed', true) || x))) $$;
create or replace function pg_temp.res(i text, st text, v numeric default null, x jsonb default '{}') returns jsonb language sql as $$
  select public.casino_mkt_push(jsonb_build_object('results', jsonb_build_array(jsonb_build_object('id', i, 'cond', 'c' || i, 'token', 't' || i, 'state', st, 'value', v) || x), 'done', '{"results": "t"}'::jsonb)) $$;
create or replace function pg_temp.pass(s int) returns void language sql as $$
  update public.casino_mkt_asks set asked_at = asked_at - make_interval(secs => s) where decided_at is null;
  update public.casino_mkt_prices set at = at - make_interval(secs => s), ref_at = ref_at - make_interval(secs => s), hold_until = hold_until - make_interval(secs => s);
  update public.casino_mkt_beat set at = at - make_interval(secs => s);
  update public.casino_mkt_markets set result_since = result_since - make_interval(secs => s), gone_at = gone_at - make_interval(secs => s), ends = ends - make_interval(secs => s), starts = starts - make_interval(secs => s);
  update public.casino_mkt_tickets set ends = ends - make_interval(secs => s); $$;
-- a long quiet stretch: no memory of the last price
create or replace function pg_temp.calm() returns void language sql as $$ select pg_temp.pass(60); update public.casino_mkt_prices set ref = null, hold_until = null $$;
-- the player
create or replace function pg_temp.bet(i text, side int, price int, stake bigint, k uuid default gen_random_uuid(), n int default 1) returns jsonb language plpgsql as $$
declare r jsonb; begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; r := public.casino_mkt_bet(i, side, price, stake, k); reset role; return r; end $$;
create or replace function pg_temp.sell(t bigint, v bigint, k uuid default gen_random_uuid(), n int default 1) returns jsonb language plpgsql as $$
declare r jsonb; begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; r := public.casino_mkt_sell(t, v, k); reset role; return r; end $$;
create or replace function pg_temp.state(t bigint default null, n int default 1) returns jsonb language plpgsql as $$
declare r jsonb; begin perform casino_test.as_user(pg_temp.u(n)); set local role authenticated; r := public.casino_mkt_state(t); reset role; return r; end $$;
create or replace function pg_temp.event(e text) returns jsonb language plpgsql as $$
declare r jsonb; begin perform casino_test.as_user(pg_temp.u(1)); set local role authenticated; r := public.casino_mkt_event(e); reset role; return r; end $$;
create or replace function pg_temp.fails(sql text, want text) returns void language plpgsql as $$
begin execute sql; raise exception 'FAIL: no error from %', sql;
exception when others then if sqlerrm like 'FAIL:%' or sqlerrm not ilike '%' || want || '%' then raise exception 'FAIL: % gave "%", wanted "%"', sql, sqlerrm, want; end if; reset role; end $$;
create or replace function pg_temp.ask() returns text language sql as $$ select coalesce(outcome, 'waiting') || coalesce(': ' || why, '') from public.casino_mkt_asks order by id desc limit 1 $$;
create or replace function pg_temp.last() returns public.casino_mkt_tickets language sql as $$ select * from public.casino_mkt_tickets order by placed_at desc, id desc limit 1 $$;
-- ask, wait, read again at the same price: the ordinary way in
create or replace function pg_temp.buy(i text, side int, stake bigint, n int default 1) returns bigint language plpgsql as $$
declare p public.casino_mkt_prices; q record; r jsonb;
begin
  select * into p from public.casino_mkt_prices where market_id = i;
  perform pg_temp.px(i, p.bid, p.ask); select * into p from public.casino_mkt_prices where market_id = i;
  select * into q from public.casino_mkt_quote(p, side);
  r := pg_temp.bet(i, side, q.price, stake, gen_random_uuid(), n);
  if r->>'ok' <> 'true' then raise exception 'FAIL: buy %: %', i, r; end if;
  perform pg_temp.pass(9); perform pg_temp.px(i, p.bid, p.ask);
  if pg_temp.ask() <> 'done' then raise exception 'FAIL: buy %: %', i, pg_temp.ask(); end if;
  return (select ticket_id from public.casino_mkt_asks order by id desc limit 1);
end $$;
-- decided for good: read as final twice, more than ten minutes apart
create or replace function pg_temp.final(i text, v numeric) returns void language sql as $$ select pg_temp.res(i, 'final', v); select pg_temp.pass(601); select pg_temp.res(i, 'final', v); $$;
-- every chip accounted for: wallets are what the ledger says, and each ticket number moved money at most once each way
create or replace function pg_temp.exact(what text) returns void language plpgsql as $$
begin
  perform pg_temp.check(not exists (select 1 from public.casino_wallets w where w.balance <> (select sum(delta) from public.casino_ledger l where l.user_id = w.user_id)), what || ': wallet = ledger');
  perform pg_temp.check(not exists (select 1 from public.casino_mkt_tickets k where
      (select coalesce(sum(delta), 0) from public.casino_ledger l where l.note->>'ticket' = 'm' || k.id) <> k.payout - k.stake
      or k.payout <> case k.status when 'won' then k.pays when 'refunded' then k.payout when 'sold' then k.payout else 0 end), what || ': ticket = its ledger rows');
  perform pg_temp.check(not exists (select 1 from public.casino_mkt_tickets where status = 'refunded' and payout > stake), what || ': a refund is never more than the stake');
  perform pg_temp.check(not exists (select 1 from public.casino_mkt_asks a where a.kind = 'buy' and a.outcome is distinct from 'done' and
      (select coalesce(sum(delta), 0) from public.casino_ledger l where l.note->>'ticket' = 'm' || a.ticket_no) <> case when a.decided_at is null then -a.stake else 0 end), what || ': a bet that did not go in cost nothing');
end $$;

set role authenticated; select casino_test.as_user(pg_temp.u(1)); select public.casino_enter(); select casino_test.as_user(pg_temp.u(2)); select public.casino_enter(); reset role;
select public.casino_apply(pg_temp.u(1), 'test', 900000 - pg_temp.bal(1), '{}'); select public.casino_apply(pg_temp.u(2), 'test', 900000 - pg_temp.bal(2), '{}');

-- ---------- off until switched on, then per market, event and category
select pg_temp.cat(pg_temp.q('a1', 'A'), pg_temp.q('a2', 'A'), pg_temp.q('a3', 'A'), pg_temp.q('b1', 'B', '{"one": false, "cat": "crypto"}'), pg_temp.q('b2', 'B', '{"one": false, "cat": "crypto"}'),
  pg_temp.q('c1', 'C', '{"side0": "Lions", "side1": "Bears"}'));
select pg_temp.px('a1', .40, .41); select pg_temp.px('a2', .30, .31); select pg_temp.px('a3', .20, .21); select pg_temp.px('b1', .50, .51); select pg_temp.px('b2', .60, .61); select pg_temp.px('c1', .50, .52);
select pg_temp.eq(pg_temp.bet('a1', 0, 132, 100) #>> '{shut}', 'off', 'closed until switched on');
select pg_temp.eq(jsonb_array_length(pg_temp.event('A')->'outcomes'), 0, 'and shows nothing');
update public.casino_mkt_cfg set enabled = true where id;
select pg_temp.eq(jsonb_array_length(pg_temp.event('A')->'outcomes'), 3, 'on');
update public.casino_mkt_markets set off = true where id = 'a1'; select pg_temp.eq(pg_temp.bet('a1', 0, 132, 100) #>> '{shut}', 'off', 'one market off'); update public.casino_mkt_markets set off = false where id = 'a1';
update public.casino_mkt_events set off = true where id = 'A'; select pg_temp.eq(pg_temp.bet('a1', 0, 132, 100) #>> '{shut}', 'off', 'one event off'); update public.casino_mkt_events set off = false where id = 'A';
update public.casino_mkt_cats set active = false where key = 'sports'; select pg_temp.eq(pg_temp.bet('a1', 0, 132, 100) #>> '{shut}', 'off', 'one category off');
select pg_temp.eq(jsonb_array_length(pg_temp.event('A')->'outcomes'), 0, 'hidden with it'); update public.casino_mkt_cats set active = true;

-- ---------- the price: the market's asking price plus 2 cents, rounded against the player; both sides of anything cost over 100
select pg_temp.eq((select price from public.casino_mkt_prices p, public.casino_mkt_quote(p, 0) where market_id = 'a1'), 132, 'yes at 41 + 2');
select pg_temp.eq((select price from public.casino_mkt_prices p, public.casino_mkt_quote(p, 1) where market_id = 'a1'), -164, 'no at 60 + 2');
select pg_temp.check(bool_and(public.casino_sports_payout(10000, array[q0.price]) * (p.ask + .02) <= 10000 and public.casino_sports_payout(10000, array[q1.price]) * (1 - p.bid + .02) <= 10000), 'never a price better than it') from public.casino_mkt_prices p, public.casino_mkt_quote(p, 0) q0, public.casino_mkt_quote(p, 1) q1;
do $$ declare b numeric; a numeric; r0 record; r1 record; p public.casino_mkt_prices; n int := 0; begin   -- every tenth-of-a-cent book
  for i in 1..999 loop for w in 1..4 loop
    b := i / 1000.0; a := b + w / 100.0; continue when a >= 1; p.market_id := 'x'; p.bid := b; p.ask := a;
    select * into r0 from public.casino_mkt_quote(p, 0); select * into r1 from public.casino_mkt_quote(p, 1);
    if r0.price is not null then perform pg_temp.check(a between .03 and .95 and public.casino_sports_chance(r0.price) >= a + .02, 'yes at ' || a); n := n + 1; end if;
    if r1.price is not null then perform pg_temp.check(1 - b between .03 and .95 and public.casino_sports_chance(r1.price) >= 1 - b + .02, 'no at ' || b); n := n + 1; end if;
  end loop; end loop;
  perform pg_temp.check(n > 7000, 'most of them do have a price');
end $$;
select pg_temp.px('a1', .40, .45); select pg_temp.eq(pg_temp.bet('a1', 0, 110, 100) #>> '{shut}', 'price', 'too wide'); 
select pg_temp.px('a1', null, .41); select pg_temp.eq(pg_temp.bet('a1', 0, 132, 100) #>> '{shut}', 'price', 'nobody buying: no price');
select pg_temp.px('a1', .40, null); select pg_temp.eq(pg_temp.bet('a1', 1, -164, 100) #>> '{shut}', 'price', 'nobody selling: no price');
select pg_temp.px('a1', .40, .41);

-- ---------- a bet: the stake leaves at once, rides, and goes in only on a read made after the wait
create temp table t0 as select pg_temp.bal() as b, public.casino_total(pg_temp.u(1)) as tot, (public.casino_house()->>'net')::bigint as house;
select pg_temp.eq(pg_temp.bet('a1', 0, 132, 1000, '00000000-0000-0000-0000-000000000001')->>'ok', 'true', 'asked');
select pg_temp.eq(pg_temp.bal(), (select b - 1000 from t0), 'the stake is out of the wallet while it waits: no free change of mind');
select pg_temp.eq(public.casino_total(pg_temp.u(1)), (select tot from t0), 'and still counts as theirs');
select pg_temp.eq((public.casino_house()->>'net')::bigint, (select house from t0), 'and is not the house''s yet');
select pg_temp.eq((pg_temp.bet('a1', 0, 132, 1000, '00000000-0000-0000-0000-000000000001') #>> '{ask,outcome}'), null, 'a double tap is the same bet');
select pg_temp.fails($$select pg_temp.bet('a2', 0, 200, 100)$$, 'One at a time');
select pg_temp.px('a1', .40, .41); select pg_temp.eq(pg_temp.ask(), 'waiting', 'nothing before the wait is over');
select pg_temp.pass(9); select public.casino_mkt_push('{}'); select pg_temp.eq(pg_temp.ask(), 'waiting', 'an older read decides nothing');
select pg_temp.px('a1', .41, .42); select pg_temp.eq(pg_temp.ask(), 'done', 'in, a cent of movement is fine');
select pg_temp.eq((select row(price, stake, pays, worth, status)::text from pg_temp.last()), '(132,1000,2320,1000,open)', 'at the price they saw');
select pg_temp.eq(pg_temp.bal(), (select b - 1000 from t0), 'taken once');
select pg_temp.eq(public.casino_total(pg_temp.u(1)), (select tot from t0), 'still riding');
select pg_temp.eq(pg_temp.bet('a1', 0, 132, 1000, '00000000-0000-0000-0000-000000000001') #>> '{ask,ticket,stake}', '1000', 'the key again answers with the ticket');
select pg_temp.eq((select count(*)::int from public.casino_mkt_tickets), 1, 'one ticket'); select pg_temp.exact('one bet');

-- ---------- NEWS. The player knows; our price is old when they tap. Whatever the read after the wait shows, there's nothing in it.
do $$ declare b bigint := pg_temp.bal(); begin
  perform pg_temp.px('c1', .50, .52); perform pg_temp.bet('c1', 0, -118, 5000); perform pg_temp.pass(9); perform pg_temp.px('c1', .90, .92);
  perform pg_temp.eq(pg_temp.ask(), 'moved: moving', 'the price jumped: not placed'); perform pg_temp.eq(pg_temp.bal(), b, 'and paid back');
  perform pg_temp.eq(pg_temp.bet('c1', 0, -1567, 100) #>> '{shut}', 'moving', 'nobody bets it for ten minutes');
  perform pg_temp.pass(601); perform pg_temp.px('c1', .90, .92); perform pg_temp.px('c1', .90, .92); perform pg_temp.eq(pg_temp.bet('c1', 0, -1567, 100) ->> 'ok', 'true', 'then again'); perform pg_temp.pass(9); perform pg_temp.px('c1', .88, .90);
  perform pg_temp.eq(pg_temp.ask(), 'moved', 'two cents either way is not the price they took'); perform pg_temp.eq(pg_temp.bal(), b, 'paid back');
  perform pg_temp.px('c1', .88, .90); perform pg_temp.bet('c1', 0, -1150, 100); perform pg_temp.pass(9); perform pg_temp.px('c1', .88, .90, '{"shut": "result coming"}');
  perform pg_temp.eq(pg_temp.ask(), 'closed: paused', 'somebody reported a result meanwhile'); perform pg_temp.eq(pg_temp.bal(), b, 'paid back');
  perform pg_temp.px('c1', .88, .90); perform pg_temp.bet('c1', 0, -1150, 100); perform pg_temp.pass(9); perform pg_temp.px('c1', null, null);
  perform pg_temp.eq(pg_temp.ask(), 'closed', 'the book emptied'); perform pg_temp.eq(pg_temp.bal(), b, 'paid back');
  perform pg_temp.px('c1', .88, .90); perform pg_temp.bet('c1', 0, -1150, 100); perform pg_temp.pass(46); perform pg_temp.eq(pg_temp.bal(), b - 100, 'the reader is down: still held');
  perform pg_temp.eq(pg_temp.state() #>> '{ask,outcome}', 'late', 'looking at the page gives it back'); perform pg_temp.eq(pg_temp.bal(), b, 'all of it');
  perform pg_temp.px('c1', .88, .90); perform pg_temp.bet('c1', 0, -1150, 100); perform pg_temp.pass(46); perform pg_temp.px('c1', .88, .90);
  perform pg_temp.eq(pg_temp.ask(), 'late', 'and so does the reader when it is back'); perform pg_temp.eq(pg_temp.bal(), b, 'once');
  perform pg_temp.eq(pg_temp.state() #>> '{ask,outcome}', 'late', 'said'); perform pg_temp.eq(pg_temp.bal(), b, 'and never twice');
  perform pg_temp.pass(46); perform pg_temp.eq(pg_temp.bet('c1', 0, -1150, 100) #>> '{shut}', 'stale', 'an old price starts no bet');
  perform pg_temp.pass(900); perform pg_temp.eq(jsonb_array_length(pg_temp.event('C')->'outcomes'), 0, 'and 15 minutes later isn''t shown');
  perform pg_temp.exact('news');
end $$;
-- the off switch while a bet waits
do $$ declare b bigint := pg_temp.bal(); begin
  perform pg_temp.px('a2', .30, .31); perform pg_temp.bet('a2', 0, 203, 100); update public.casino_mkt_cfg set enabled = false where id; perform pg_temp.pass(9); perform pg_temp.px('a2', .30, .31);
  perform pg_temp.eq(pg_temp.ask(), 'closed: off', 'switched off meanwhile'); perform pg_temp.eq(pg_temp.bal(), b, 'paid back'); update public.casino_mkt_cfg set enabled = true where id;
end $$;

-- ---------- when betting stops: an hour before the end, at the start of a match, and never on something settled
select pg_temp.cat(pg_temp.q('d1', 'D', jsonb_build_object('ends', now() + interval '59 minutes')), pg_temp.q('d2', 'D2', jsonb_build_object('starts', now() - interval '1 second')), pg_temp.q('d3', 'D3', jsonb_build_object('ends', now() + interval '61 minutes')));
select pg_temp.px('d1', .5, .51); select pg_temp.px('d2', .5, .51); select pg_temp.px('d3', .5, .51);
select pg_temp.eq(pg_temp.bet('d1', 0, -113, 100) #>> '{shut}', 'closing', 'last hour'); select pg_temp.eq(pg_temp.bet('d2', 0, -113, 100) #>> '{shut}', 'started', 'under way'); select pg_temp.eq(pg_temp.bet('d3', 0, -113, 100) ->> 'ok', 'true', '61 minutes out');
select pg_temp.pass(9); select pg_temp.res('d3', 'proposed'); select pg_temp.px('d3', .5, .51); select pg_temp.eq(pg_temp.ask(), 'closed: result', 'a result was proposed while it waited');

-- ---------- NO SURE THINGS
select pg_temp.px('a1', .40, .41); select pg_temp.fails($$select pg_temp.bet('a1', 1, -164, 100)$$, 'other side');     -- holds yes
select pg_temp.buy('b1', 0, 100); select pg_temp.px('b2', .60, .61);
select pg_temp.fails($$select pg_temp.bet('b2', 1, 138, 100)$$, 'One pick at a time');     -- "by March" and "by June"
do $$ declare b1 bigint; begin b1 := pg_temp.buy('b1', 0, 100); perform pg_temp.check(b1 is not null, 'more of the same is fine'); end $$;
-- one winner out of three: backing two is a bet, backing all three for less than it pays is not
do $$ declare stake3 bigint; begin
  perform pg_temp.buy('a2', 0, 1000);                               -- a1 pays 2320, a2 pays 3030
  perform pg_temp.calm(); perform pg_temp.px('a3', .05, .06); perform pg_temp.calm(); perform pg_temp.px('a3', .05, .06);
  perform pg_temp.eq((select price from public.casino_mkt_prices p, public.casino_mkt_quote(p, 0) where market_id = 'a3'), 1150, 'a3 fell to 12.5 times');
  perform pg_temp.fails($q$select pg_temp.bet('a3', 0, 1150, 200)$q$, 'win whatever happens');     -- 2,200 in, never less than 2,320 back
  perform pg_temp.eq(pg_temp.bet('a3', 0, 1150, 100)->>'ok', 'true', '1,250 for a3 would still lose'); perform pg_temp.pass(9); perform pg_temp.px('a3', .05, .06);
end $$;
-- betting against everybody: one of them wins, the others all pay
select pg_temp.cat(pg_temp.q('e1', 'E'), pg_temp.q('e2', 'E'), pg_temp.q('e3', 'E'));
select pg_temp.px('e1', .33, .34); select pg_temp.px('e2', .33, .34); select pg_temp.px('e3', .33, .34);
select pg_temp.buy('e1', 1, 6900), pg_temp.buy('e2', 1, 6900);                                       -- 10,000 each at 69
select pg_temp.px('e3', .33, .34); select pg_temp.eq(pg_temp.bet('e3', 1, -223, 6900)->>'ok', 'true', 'at honest prices all three cost more than they pay'); select pg_temp.pass(9); select pg_temp.px('e3', .33, .34);
select pg_temp.eq((select sum(stake)::int from public.casino_mkt_tickets where event_id = 'E'), 20700, 'three in');
select pg_temp.check((select 2 * min(pays) < sum(stake) from public.casino_mkt_tickets where event_id = 'E'), 'and lose whoever wins');
select pg_temp.px('e1', .45, .46); select pg_temp.calm(); select pg_temp.px('e1', .45, .46); select pg_temp.px('e2', .33, .34); select pg_temp.px('e3', .33, .34);
select pg_temp.eq(pg_temp.bet('e2', 1, -223, 100, gen_random_uuid(), 2) #>> '{shut}', 'moving', 'chances that add up to 111: the whole event waits');
-- the search for one: random books, random tickets, all allowed bets on one event: never a set that can't lose
do $$ declare r int; i int; s int; q record; p public.casino_mkt_prices; m text; lo bigint; cost bigint; tried int := 0; refused int := 0; x numeric; xs numeric[]; j int; begin
  perform setseed(0.42);
  for r in 1..60 loop
    perform pg_temp.cat(pg_temp.q('r1' || r, 'R' || r), pg_temp.q('r2' || r, 'R' || r), pg_temp.q('r3' || r, 'R' || r));
    for i in 1..9 loop
      m := 'r' || (1 + floor(random() * 3))::int || r; s := floor(random() * 2)::int;
      update public.casino_mkt_prices set ref = null, hold_until = null, at = at - interval '1 minute';   -- days apart, everything changed
      select array_agg(greatest(.04, round((w / sum)::numeric, 2))) into xs from (select w, sum(w) over () from (select -ln(random()) as w from generate_series(1, 3)) a) b;
      for j in 1..3 loop perform pg_temp.px('r' || j || r, xs[j] - .01, xs[j]); end loop; x := xs[substr(m, 2, 1)::int] - .01; select * into p from public.casino_mkt_prices where market_id = m; select * into q from public.casino_mkt_quote(p, s); continue when q.price is null;
      begin
        perform pg_temp.bet(m, s, q.price, 50 + floor(random() * 500)::bigint, gen_random_uuid(), 2); perform pg_temp.pass(9); perform pg_temp.px(m, x, x + .01); tried := tried + 1;
      exception when others then if sqlerrm not like '%other side%' and sqlerrm not like '%whatever happens%' then raise; end if; reset role; refused := refused + 1; end;
    end loop;
    select sum(stake) into cost from public.casino_mkt_tickets where user_id = pg_temp.u(2) and event_id = 'R' || r;
    select min((select coalesce(sum(k.pays), 0) from public.casino_mkt_tickets k where k.user_id = pg_temp.u(2) and k.event_id = 'R' || r and (k.market_id = w.id) = (k.side = 0))) into lo from (select id from public.casino_mkt_markets where event_id = 'R' || r) w;
    perform pg_temp.check(cost is null or lo < cost, 'event R' || r || ' can lose');
    update public.casino_mkt_tickets set status = 'refunded' , payout = stake where user_id = pg_temp.u(2) and event_id = 'R' || r and status = 'open' and public.casino_apply(user_id, 'sportsbook', stake, jsonb_build_object('ticket', 'm' || id, 'refund', true)) is not null;
    commit;   -- or the dead rows pile up and it crawls
  end loop;
  perform pg_temp.check(tried > 250 and refused > 30, 'the search did something: ' || tried || ' in, ' || refused || ' refused');
end $$;
select pg_temp.exact('no sure things');
-- a favorite that ends 50/50 gives back half of what it pays, never the whole stake
do $$ declare t bigint; b bigint; begin
  perform pg_temp.cat(pg_temp.q('n1', 'N')); perform pg_temp.px('n1', .89, .90); t := pg_temp.buy('n1', 0, 10000); b := pg_temp.bal(); perform pg_temp.final('n1', .5);
  perform pg_temp.eq(pg_temp.bal() - b, floor((select pays from public.casino_mkt_tickets where id = t) * .5)::bigint, 'half of what it pays'); perform pg_temp.check(pg_temp.bal() - b < 5500, 'not the 10,000');
end $$;
-- one of three is out for good: the two that are left are the whole field
do $$ begin
  perform pg_temp.cat(pg_temp.q('o1', 'O'), pg_temp.q('o2', 'O'), pg_temp.q('o3', 'O')); perform pg_temp.px('o1', .40, .41); perform pg_temp.px('o2', .30, .31); perform pg_temp.px('o3', .28, .29); perform pg_temp.buy('o1', 0, 1000);
  perform pg_temp.res('o3', 'final', 0); perform pg_temp.calm(); perform pg_temp.px('o1', .60, .61); perform pg_temp.px('o2', .39, .40);
  perform pg_temp.fails($q$select pg_temp.bet('o2', 0, 138, 1000)$q$, 'win whatever happens');
end $$;
-- a price that was gone for hours and comes back somewhere else is news too
select pg_temp.px('o2', null, null); select pg_temp.pass(7200); select pg_temp.px('o2', .50, .51); select pg_temp.eq(pg_temp.bet('o2', 0, -113, 100, gen_random_uuid(), 2) #>> '{shut}', 'moving', 'back, 10 cents away');

-- ---------- limits
select pg_temp.px('c1', .50, .52);  select pg_temp.calm(); select pg_temp.px('c1', .50, .52);
select pg_temp.fails($$select pg_temp.bet('c1', 0, -118, 100001)$$, '100,000 is the most');
select pg_temp.cat(pg_temp.q('f1', 'F')); select pg_temp.px('f1', .03, .04);
select pg_temp.fails($$select pg_temp.bet('f1', 0, 1567, 90000)$$, '1,000,000 at most');
update public.casino_mkt_cfg set max_event = 1500 where id; select pg_temp.fails($$select pg_temp.bet('a1', 0, 132, 501)$$, 'most you can have') from pg_temp.px('a1', .40, .41); update public.casino_mkt_cfg set max_event = 250000 where id;
update public.casino_mkt_cfg set max_open = 2 where id; select pg_temp.fails($$select pg_temp.bet('c1', 0, -118, 100)$$, 'open tickets is the limit'); update public.casino_mkt_cfg set max_open = 30 where id;
update public.casino_mkt_cfg set max_liability = 1000 where id; select pg_temp.bet('c1', 0, -118, 1000);   -- 847 at risk, waiting
select pg_temp.fails($$select pg_temp.bet('c1', 0, -118, 1000, gen_random_uuid(), 2)$$, 'all he can handle'); update public.casino_mkt_cfg set max_liability = 5000000 where id;
select pg_temp.pass(9); select pg_temp.px('c1', .50, .52); select pg_temp.eq(pg_temp.ask(), 'done', 'the first one is in');
select pg_temp.fails($$select pg_temp.bet('c1', 0, -118, 99999999)$$, ''); select pg_temp.fails($$select pg_temp.bet('nope', 0, -118, 100)$$, 'no such bet'); select pg_temp.fails($$select pg_temp.bet('c1', 2, -118, 100)$$, 'missing something');
select pg_temp.eq(pg_temp.bet('c1', 0, 120, 100) ->> 'price', '-118', 'a price they made up'); 
select pg_temp.fails($$select pg_temp.bet('c1', 0, -118, 100, gen_random_uuid(), 3)$$, '');   -- never came in the door
-- a bonus on the clock has to be played at the tables
insert into public.casino_promo_offers (user_id, kind, mech, status, source, expires_at, wager_need, wager_until, params)
  values (pg_temp.u(1), 'chips', 'chips', 'used', 'test', now() + interval '1 day', 100, now() + interval '5 minutes', '{}');
select pg_temp.fails($$select pg_temp.bet('c1', 0, -118, 100)$$, 'bonus at the tables first'); update public.casino_promo_offers set settled_at = now() where user_id = pg_temp.u(1);
select pg_temp.exact('limits');

do $$ declare i text; begin for i in select distinct market_id from public.casino_mkt_tickets where status = 'open' loop perform pg_temp.final(i, 0); end loop; end $$;   -- a clean slate
select pg_temp.exact('losers');

-- ---------- EVERY WAY IT CAN END. One ticket on each side of each.
do $$ declare i int; k text; yes bigint; no_ bigint; b1 bigint; b2 bigint; kinds text[] := array['w1', 'w0', 'half', 'third', 'gone', 'never']; v public.casino_mkt_tickets; z public.casino_mkt_tickets; s0 bigint; s1 bigint; begin
  foreach k in array kinds loop
    perform pg_temp.cat(pg_temp.q(k, 'G' || k, '{"one": false}')); perform pg_temp.px(k, .50, .52);
    yes := pg_temp.buy(k, 0, 1000, 1); no_ := pg_temp.buy(k, 1, 1000, 2);
    b1 := pg_temp.bal(1); b2 := pg_temp.bal(2);
    perform pg_temp.px(k, .995, .999); perform public.casino_mkt_settle(); perform pg_temp.res(k, 'proposed'); perform pg_temp.pass(5000); perform pg_temp.res(k, 'disputed'); perform pg_temp.pass(5000); perform pg_temp.res(k, 'proposed'); perform pg_temp.pass(5000); perform pg_temp.res(k, 'proposed');
    perform pg_temp.eq(pg_temp.bal(1), b1, k || ': a price near 100, a proposed and a disputed result pay nothing');
    if k in ('w1', 'w0', 'half', 'third') then
      perform pg_temp.res(k, 'final', case k when 'w1' then 1 when 'w0' then 0 when 'half' then .5 else .3333 end);
      perform pg_temp.pass(300); perform pg_temp.res(k, 'final', case k when 'w1' then 1 when 'w0' then 0 when 'half' then .5 else .3333 end);
      perform pg_temp.eq(pg_temp.bal(1), b1, k || ': read once is not enough');
      perform pg_temp.pass(301); perform pg_temp.res(k, 'final', case k when 'w1' then 1 when 'w0' then 0 when 'half' then .5 else .3333 end);
    elsif k = 'gone' then
      perform pg_temp.res(k, 'missing'); perform pg_temp.pass(6 * 86400); perform pg_temp.res(k, 'missing'); perform pg_temp.eq(pg_temp.bal(1), b1, 'six days gone: wait');
      perform pg_temp.res(k, 'open'); perform pg_temp.res(k, 'missing'); perform pg_temp.pass(2 * 86400); perform pg_temp.res(k, 'missing'); perform pg_temp.eq(pg_temp.bal(1), b1, 'it was back in between: the week starts over');
      perform pg_temp.pass(5 * 86400); perform public.casino_mkt_settle(); perform pg_temp.eq(pg_temp.bal(1), b1, 'and not while our own reads are down');
      perform pg_temp.res(k, 'missing');
    else
      perform pg_temp.res(k, 'open', null, jsonb_build_object('ends', now() + interval '90 days')); perform pg_temp.pass(60 * 86400); perform pg_temp.res(k, 'open'); perform pg_temp.eq(pg_temp.bal(1), b1, 'the date slipped: wait with it');
      perform pg_temp.pass(80 * 86400); perform pg_temp.res(k, 'disputed'); perform pg_temp.eq(pg_temp.bal(1), b1, '50 days late: wait'); perform pg_temp.pass(11 * 86400); perform pg_temp.res(k, 'disputed');
    end if;
    select * into v from public.casino_mkt_tickets where id = yes; select * into z from public.casino_mkt_tickets where id = no_;
    perform pg_temp.eq(v.status || ' ' || z.status, case k when 'w1' then 'won lost' when 'w0' then 'lost won' else 'refunded refunded' end, k);
    s0 := case k when 'half' then least(1000, floor(v.pays * .5)) when 'third' then least(1000, floor(v.pays * .3333)) else 1000 end; s1 := case k when 'half' then least(1000, floor(z.pays * .5)) when 'third' then least(1000, floor(z.pays * .6667)) else 1000 end;
    perform pg_temp.eq(pg_temp.bal(1) - b1, case k when 'w1' then v.pays when 'w0' then 0 else s0 end, k || ': yes paid'); perform pg_temp.eq(pg_temp.bal(2) - b2, case k when 'w1' then 0 when 'w0' then z.pays else s1 end, k || ': no paid');
    perform pg_temp.pass(601); perform pg_temp.res(k, 'final', 1); perform public.casino_mkt_settle(); perform pg_temp.res(k, 'final', 0); perform public.casino_mkt_settle();
    perform pg_temp.eq(pg_temp.bal(1) - b1, case k when 'w1' then v.pays when 'w0' then 0 else s0 end, k || ': once, whatever is read afterwards');
  end loop;
  perform pg_temp.check((select corrected is not null from public.casino_mkt_markets where id = 'w1'), 'a result that changed after paying is kept for a person'); perform pg_temp.check(public.casino_mkt_health()->>'problems' like '%changed after paying%', 'and reported');
  perform pg_temp.exact('endings');
end $$;
-- a final that turns into a dispute before the second read: nothing paid, starts over
do $$ declare b bigint; t bigint; begin
  perform pg_temp.cat(pg_temp.q('h1', 'H')); perform pg_temp.px('h1', .5, .52); t := pg_temp.buy('h1', 0, 1000); b := pg_temp.bal();
  perform pg_temp.res('h1', 'final', 0); perform pg_temp.pass(601); perform pg_temp.res('h1', 'disputed'); perform pg_temp.res('h1', 'final', 1); perform pg_temp.pass(601); perform pg_temp.res('h1', 'disputed');
  perform pg_temp.eq((select status from public.casino_mkt_tickets where id = t), 'open', 'flip-flops settle nothing');
  perform pg_temp.res('h1', 'final', 0); perform pg_temp.pass(300); perform pg_temp.res('h1', 'final', 1); perform pg_temp.pass(302); perform pg_temp.res('h1', 'final', 1); perform pg_temp.eq(pg_temp.bal(), b, 'the clock is the last answer''s');
  perform pg_temp.pass(300); perform pg_temp.res('h1', 'final', 1); perform pg_temp.eq(pg_temp.bal(), b + 1847, 'paid on the answer that stood');
end $$;

-- ---------- the question changes under a ticket
do $$ declare b bigint; t bigint; begin
  perform pg_temp.cat(pg_temp.q('i1', 'I')); perform pg_temp.px('i1', .5, .52); t := pg_temp.buy('i1', 0, 1000); b := pg_temp.bal();
  perform pg_temp.cat(pg_temp.q('i1', 'I', '{"question": "Reworded?", "rule": "New rule."}'));
  perform pg_temp.eq((select question || rule from public.casino_mkt_tickets where id = t), 'Question i1?Pays if i1 happens.', 'renamed: the ticket keeps what they read');
  perform pg_temp.cat(pg_temp.q('i1', 'I', '{"token": "other"}'));                                       -- same number, different question
  perform pg_temp.check((select off and token = 'ti1' from public.casino_mkt_markets where id = 'i1'), 'swapped: switched off, ours stays what it was');
  perform pg_temp.cat(pg_temp.q('i1', 'I', '{"side0": "No", "side1": "Yes"}')); perform pg_temp.eq((select side0 from public.casino_mkt_markets where id = 'i1'), 'Yes', 'sides don''t turn around');
  perform pg_temp.res('i1', 'final', 1, '{"token": "other"}'); perform pg_temp.pass(601); perform pg_temp.res('i1', 'final', 1, '{"token": "other"}'); perform pg_temp.eq(pg_temp.bal(), b, 'its result isn''t ours');
  perform pg_temp.pass(8 * 86400); perform pg_temp.res('i1', 'missing'); perform pg_temp.eq(pg_temp.bal(), b + 1000, 'merged away for a week: stake back');
end $$;

-- ---------- cash-out: the market's buying price less 2 cents, same wait, same check
do $$ declare b bigint; t bigint; v bigint; k uuid := gen_random_uuid(); n int; begin
  perform pg_temp.cat(pg_temp.q('j1', 'J')); perform pg_temp.px('j1', .50, .51); t := pg_temp.buy('j1', 0, 1000); b := pg_temp.bal();
  v := (pg_temp.state(t) #>> '{open,0,cash}')::bigint; perform pg_temp.eq(v, floor((select pays from public.casino_mkt_tickets where id = t) * .48)::bigint, 'the offer'); perform pg_temp.check(v < 1000, 'in and straight out costs');
  perform pg_temp.fails(format('select pg_temp.sell(%s, %s, gen_random_uuid(), 2)', t, v), 'isn''t open');      -- somebody else's
  perform pg_temp.eq(pg_temp.sell(t, v + 500) ->> 'value', v::text, 'a number they made up');
  perform pg_temp.eq(pg_temp.sell(t, v, k)->>'ok', 'true', 'asked'); perform pg_temp.eq(pg_temp.bal(), b, 'nothing yet');
  perform pg_temp.pass(9); perform pg_temp.px('j1', .10, .11); perform pg_temp.eq(pg_temp.ask(), 'moved: moving', 'bad news while it waited'); perform pg_temp.eq(pg_temp.bal(), b, 'no sale');
  perform pg_temp.calm(); perform pg_temp.px('j1', .60, .61); perform pg_temp.calm(); perform pg_temp.px('j1', .60, .61); v := (pg_temp.state(t) #>> '{open,0,cash}')::bigint; k := gen_random_uuid();
  perform pg_temp.sell(t, v, k); perform pg_temp.sell(t, v, k); perform pg_temp.pass(9); perform pg_temp.px('j1', .60, .61); perform pg_temp.eq(pg_temp.ask(), 'done', 'sold'); perform pg_temp.eq(pg_temp.bal(), b + v, 'for what it said');
  perform pg_temp.fails(format('select pg_temp.sell(%s, %s)', t, v), 'isn''t open'); perform pg_temp.final('j1', 1); perform pg_temp.eq(pg_temp.bal(), b + v, 'and that was the end of it');
  -- settled while the cash-out waits: paid once, as settled
  perform pg_temp.cat(pg_temp.q('j2', 'J2')); perform pg_temp.px('j2', .50, .51); t := pg_temp.buy('j2', 0, 1000); b := pg_temp.bal(); v := (pg_temp.state(t) #>> '{open,0,cash}')::bigint; perform pg_temp.sell(t, v);
  update public.casino_mkt_markets set result = 1, result_since = now() - interval '1 hour', result_ok_at = now() where id = 'j2'; perform public.casino_mkt_settle(); perform pg_temp.pass(9); perform public.casino_mkt_push('{}');
  perform pg_temp.eq(pg_temp.ask() like 'closed%', true, 'too late to cash out'); perform pg_temp.eq(pg_temp.bal(), b + (select pays from public.casino_mkt_tickets where id = t), 'won, once');
  -- switched off or betting closed: tickets can still go out while the price is real, and not in the last hour
  perform pg_temp.cat(pg_temp.q('j3', 'J3')); perform pg_temp.px('j3', .50, .51); t := pg_temp.buy('j3', 0, 1000); update public.casino_mkt_events set off = true where id = 'J3';
  perform pg_temp.px('j3', .50, .51); perform pg_temp.check((pg_temp.state(t) #>> '{open,0,cash}') is not null, 'an event we switched off can still be cashed out');
  update public.casino_mkt_markets set ends = now() + interval '30 minutes' where id = 'j3'; perform pg_temp.eq(pg_temp.state(t) #>> '{open,0,cash}', null, 'not in the last hour');
  perform pg_temp.exact('cash-outs');
end $$;
-- buying and selling the same thing at the same prices, any price: always a loss
do $$ declare p public.casino_mkt_prices; q record; k public.casino_mkt_tickets; n int := 0; v bigint; begin
  for i in 30..950 loop for w in 1..4 loop for s in 0..1 loop
    p.market_id := 'x'; p.bid := i / 1000.0; p.ask := p.bid + w / 1000.0; select * into q from public.casino_mkt_quote(p, s); continue when q.price is null;
    k.side := s; k.stake := 100000; k.pays := public.casino_sports_payout(100000, array[q.price]); k.status := 'open';
    -- even when the price moves by the most the wait lets through, twice
    p.bid := p.bid + case s when 0 then .015 else -.015 end; p.ask := p.ask + case s when 0 then .015 else -.015 end; v := public.casino_mkt_cash(k, p);
    perform pg_temp.check(v is null or v < 100000, 'round trip at ' || i || ' side ' || s); n := n + 1;
  end loop; end loop; end loop; perform pg_temp.check(n > 7000, 'tried them all');
end $$;

-- ---------- chips that ride for months: never worth more than they cost, less as the chance falls, nothing when as good as lost
do $$ declare t bigint; tot bigint; k public.casino_mkt_tickets; begin
  update public.casino_mkt_tickets set status = 'lost', settled_at = now() where user_id = pg_temp.u(1) and status = 'open';
  perform pg_temp.cat(pg_temp.q('l1', 'L')); perform pg_temp.px('l1', .40, .42); perform pg_temp.calm(); perform pg_temp.px('l1', .40, .42); tot := public.casino_total(pg_temp.u(1));
  t := pg_temp.buy('l1', 0, 10000); perform pg_temp.eq(public.casino_total(pg_temp.u(1)), tot, 'a bet changes nothing');
  perform pg_temp.px('l1', .80, .82); perform pg_temp.eq(public.casino_total(pg_temp.u(1)), tot, 'going well: still what it cost, so nobody becomes the Lord on a price');
  perform pg_temp.px('l1', .20, .21); perform pg_temp.eq(public.casino_riding(pg_temp.u(1)), 5000::bigint, 'half the chance, half the chips');
  perform pg_temp.px('l1', null, .03); perform pg_temp.eq(public.casino_riding(pg_temp.u(1)), 0::bigint, 'as good as lost: nothing, so it can''t hold a status');
  perform pg_temp.px('l1', null, null); perform pg_temp.eq(public.casino_riding(pg_temp.u(1)), 0::bigint, 'no price: the last one stands');
end $$;
-- the reload: not while real chips are riding, yes once they're as good as gone
do $$ declare r jsonb; begin
  perform pg_temp.calm(); perform pg_temp.px('l1', .40, .42); perform pg_temp.check(public.casino_riding(pg_temp.u(1)) > 0, 'back in it');
  perform public.casino_apply(pg_temp.u(1), 'test', -pg_temp.bal(1), '{}'); perform casino_test.as_user(pg_temp.u(1));
  r := public.casino_broke(public.casino_reload_phrase()); perform pg_temp.eq(r->>'reason', 'open_hand', 'no reload while chips are out');
  perform pg_temp.px('l1', null, .02); r := public.casino_broke(public.casino_reload_phrase()); perform pg_temp.eq(r->>'balance', '1000', 'reload once the ticket is as good as lost');
end $$;

-- ---------- finding things
do $$ declare r jsonb; begin
  perform casino_test.as_user(pg_temp.u(1));
  perform pg_temp.cat(pg_temp.q('s1', 'S', '{"title": "Best Picture Winner", "cat": "screen", "label": "100% Wolf_Man"}')); perform pg_temp.px('s1', .5, .51); perform pg_temp.cat(pg_temp.q('s2', 'S2')); perform pg_temp.px('s2', .4, .41);
  r := public.casino_mkt_board(); perform pg_temp.check((r->>'total')::int > 0 and jsonb_array_length(r->'cats') >= 2 and r #>> '{front,1,events,0,title}' is not null, 'the front has something on it');
  perform pg_temp.eq(public.casino_mkt_find(null, 'picture wolf') #>> '{events,0,id}', 'S', 'search by title and name'); perform pg_temp.eq(public.casino_mkt_find('screen') #>> '{events,0,id}', 'S', 'by shelf');
  perform pg_temp.eq(public.casino_mkt_find(null, '100%') #>> '{events,0,id}', 'S', 'a % is a %'); perform pg_temp.eq(jsonb_array_length(public.casino_mkt_find(null, 'wolf_x')->'events'), 0, 'an _ is an _'); perform pg_temp.eq(jsonb_array_length(public.casino_mkt_find('sports', 'picture')->'events'), 0, 'both at once');
  perform pg_temp.check(pg_temp.event('S') #>> '{outcomes,0,rule}' is not null and pg_temp.event('S') #>> '{outcomes,0,ends}' is not null, 'the rule and the date are there before betting');
end $$;

-- ---------- two readers at once, a broken row among good ones, and who may call what
select pg_temp.eq(pg_temp.cat(pg_temp.q('z1', 'Z'), pg_temp.q('z2', 'Z', '{"cat": "nonsense"}'), pg_temp.q('z3', 'Z'))->>'n', '2', 'one bad row costs one row');
-- the readers go quick only while somebody is on the Sports tab; the tab says so itself by asking for its board
do $$ begin
  delete from public.casino_sports_beat where part = 'page';
  insert into public.casino_presence (user_id, game, seen_at) select id, 'slots', now() from auth.users limit 1 on conflict (user_id) do update set seen_at = now();
  perform pg_temp.eq(public.casino_mkt_push('{}')->>'near', 'false', 'somebody at the slots: nobody needs the lines');
  perform pg_temp.eq(public.casino_cash_push('{}')->>'near', 'false', 'the same for cashing out');
end $$;
set role authenticated; select casino_test.as_user(pg_temp.u(1)); select public.casino_sports_state() is not null; reset role;
do $$ begin
  perform pg_temp.eq(public.casino_mkt_push('{}')->>'near', 'true', 'somebody opened the Sports tab');
  perform pg_temp.eq(public.casino_cash_push('{}')->>'near', 'true', 'the same for cashing out');
  update public.casino_sports_beat set at = now() - interval '3 minutes' where part = 'page';
  perform pg_temp.eq(public.casino_mkt_push('{}')->>'near', 'false', 'they left');
end $$;
select pg_temp.check(public.casino_mkt_push('{"prices": [{"id": "z1", "age": 0, "bid": 0.5, "ask": 0.51}, {"id": "zz", "age": "x"}]}')->>'error' is not null, 'and is mentioned');
set role authenticated; select casino_test.as_user(pg_temp.u(1));
do $$ declare f text; begin
  foreach f in array array['casino_mkt_push(''{}'')', 'casino_mkt_health()', 'casino_mkt_settle()', 'casino_mkt_decide()', 'casino_mkt_late(auth.uid())', 'casino_mkt_live(now())', 'casino_mkt_look(null)', 'casino_house()', 'casino_riding(auth.uid())'] loop
    begin execute 'select public.' || f; raise exception 'FAIL: a player can call %', f; exception when insufficient_privilege then null; end; end loop;
  foreach f in array array['cfg', 'cats', 'events', 'markets', 'prices', 'hot', 'beat', 'tickets', 'asks'] loop
    begin execute 'select 1 from public.casino_mkt_' || f; raise exception 'FAIL: a player can read %', f; exception when insufficient_privilege then null; end; end loop;
end $$;
reset role; set role anon;
do $$ declare f text; begin foreach f in array array['casino_mkt_board()', 'casino_mkt_find()', 'casino_mkt_event(''A'')', 'casino_mkt_state()'] loop
  begin execute 'select public.' || f; raise exception 'FAIL: a stranger can call %', f; exception when insufficient_privilege then null; end; end loop; end $$;
reset role;
select pg_temp.exact('the end');
