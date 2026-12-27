-- Same game, same table, whatever room each player is in (20261223210000_casino_play_together.sql).
-- Everybody keeps their own room: its limits and its odds, never the table's. A table with a host (a solo table that let
-- somebody in) goes by his room's limits: see 20261229030000_casino_ask_join.sql and ask_join.test.sql.
-- Run: tools/casino/run.sh play_together. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.u(who text) returns uuid language sql immutable as $$
  select (jsonb_build_object('main', 'a0000000-0000-0000-0000-000000000007', 'high', 'a0000000-0000-0000-0000-000000000008',
    'vegas', 'a0000000-0000-0000-0000-000000000009', 'evil', 'a0000000-0000-0000-0000-00000000000a',
    'tenm', 'a0000000-0000-0000-0000-00000000000b', 'caught', 'a0000000-0000-0000-0000-00000000000c',
    'other', '11111111-1111-1111-1111-111111111111')->>who)::uuid $$;
create or replace function pg_temp.who() returns setof text language sql immutable as $$
  select unnest(array['main', 'high', 'vegas', 'evil', 'tenm', 'caught']) $$;
create or replace function pg_temp.me(who text) returns void language sql as $$ select casino_test.as_user(pg_temp.u(who)) $$;
create or replace function pg_temp.err(who text, q text) returns text language plpgsql as $$
begin perform pg_temp.me(who); execute 'select ' || q; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.bal(who text) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = pg_temp.u(who) $$;
create or replace function pg_temp.set_bal(who text, b bigint) returns void language sql as $$
  select public.casino_apply(pg_temp.u(who), 'test', b - pg_temp.bal(who), null) where pg_temp.bal(who) <> b $$;
create or replace function pg_temp.room(who text) returns text language sql as $$ select public.casino_my_room(pg_temp.u(who)) $$;
create or replace function pg_temp.tid(who text, g text) returns bigint language sql as $$
  select (public.casino_my_seat(pg_temp.u(who), g)).table_id $$;
create or replace function pg_temp.rooms_ok(what text) returns void language plpgsql as $$
declare w text;
begin
  for w in select pg_temp.who() loop
    perform pg_temp.check(pg_temp.room(w) = case w when 'caught' then 'evil' else w end, what || ': ' || w || ' is in ' || pg_temp.room(w));
  end loop;
end $$;
-- every wallet = its ledger, and the ledger has no breaks
create or replace function pg_temp.books(what text) returns void language plpgsql as $$
begin
  perform pg_temp.check(not exists (select 1 from public.casino_wallets w where balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), what || ': wallets = ledger');
  perform pg_temp.check(not exists (select 1 from public.casino_seats where left_at is not null and riding > 0), what || ': no chips on an empty seat');
end $$;
create temp table before (who text primary key, b bigint);
create or replace function pg_temp.mark() returns void language sql as $$
  delete from before; insert into before select w, pg_temp.bal(w) from pg_temp.who() w $$;
create or replace function pg_temp.got(who text) returns bigint language sql as $$
  select pg_temp.bal($1) - b.b from before b where b.who = $1 $$;

-- ---------- the cast: one player per room, each through that room's own door ----------
do $$ declare w text; begin
  for w in select pg_temp.who() union all select 'other' loop perform pg_temp.me(w); perform public.casino_enter(); end loop;
end $$;
select pg_temp.set_bal('main', 90000);
update public.casino_wallets set broke_grants = 500 where user_id = pg_temp.u('high');
select pg_temp.set_bal('high', 90000), pg_temp.set_bal('vegas', 400000), pg_temp.set_bal('evil', 400000), pg_temp.set_bal('tenm', 20000000);
insert into public.casino_arrests (key, user_id, name, charges, seized) select 'k-pt', pg_temp.u('caught'), 'Loser 12', '{}', 0;
select pg_temp.set_bal('caught', 400000);
select pg_temp.me('high'), public.casino_room('high');
select pg_temp.me('vegas'), public.casino_vip_accept();
update public.casino_vip set status = 'evil', evil_club_at = now() where user_id = pg_temp.u('evil');
select pg_temp.me('evil'), public.casino_room('evil');
select pg_temp.me('tenm'), public.casino_room('tenm');
select pg_temp.me('caught'), public.casino_vip_accept();
select pg_temp.rooms_ok('start');

-- ---------- blackjack: six players, six ways in, one table ----------
do $$ declare w text; begin
  for w in select pg_temp.who() loop perform pg_temp.me(w); perform public.casino_sit('blackjack', false); end loop;
end $$;
select pg_temp.check((select count(distinct pg_temp.tid(w, 'blackjack')) from pg_temp.who() w) = 1, 'blackjack: everybody at one table');
select pg_temp.check((select array_agg((public.casino_my_seat(pg_temp.u(w), 'blackjack')).seat order by 1) from pg_temp.who() w) = array[1, 2, 3, 4, 5, 6], 'seats 1 to 6');
select pg_temp.check((select room from public.casino_tables where id = pg_temp.tid('main', 'blackjack')) = 'main', 'the room column still says who opened it');
select pg_temp.rooms_ok('sitting down');
select pg_temp.check(pg_temp.err('other', format('public.casino_sit(''blackjack'', false, %s)', pg_temp.tid('main', 'blackjack'))) = 'casino: table full', 'a seventh: full');
-- each one's own limits
select pg_temp.check(pg_temp.err('main', 'public.casino_bj_bet(50001)') like '%1 to 50,000%', 'main: 50,000 at most, even next to a Vegas guest');
select pg_temp.check(pg_temp.err('vegas', 'public.casino_bj_bet(4999)') like '%Vegas is 5,000', 'Vegas: 5,000 at least, even at a main floor table');
select pg_temp.check(pg_temp.err('evil', 'public.casino_bj_bet(4999)') like '%Evil Picky''s Casino is 5,000', 'Evil: 5,000 at least');
select pg_temp.check(pg_temp.err('caught', 'public.casino_bj_bet(4999)') like '%Evil Picky''s Casino is 5,000', 'the caught player: the same');
select pg_temp.check(pg_temp.err('tenm', 'public.casino_bj_bet(99999)') like '%a diamond (100,000)', 'the Club: a diamond at least');
select pg_temp.mark();
do $$ declare deck int[] := array[9,9,9,9,9,9, 8, 8,8,8,8,8,8, 5, 9,9,9]; begin   -- all 19 against a 15 that busts
  perform public.casino_bj_place(pg_temp.u('main'), 100, deck);
  perform public.casino_bj_place(pg_temp.u('high'), 60000, deck);
  perform public.casino_bj_place(pg_temp.u('vegas'), 5000, deck);
  perform public.casino_bj_place(pg_temp.u('evil'), 5000, deck);
  perform public.casino_bj_place(pg_temp.u('tenm'), 100000, deck);
  perform public.casino_bj_place(pg_temp.u('caught'), 7000, deck);
end $$;
select pg_temp.check((select phase from public.casino_tables where id = pg_temp.tid('main', 'blackjack')) = 'playing', 'dealt when all six are in');
-- mid-hand: nobody changes room
select pg_temp.check(pg_temp.err('vegas', 'public.casino_room(''main'')') = 'casino: finish your hand first', 'no walking out of Vegas mid-hand');
select pg_temp.check(pg_temp.err('high', 'public.casino_room(''main'')') = 'casino: finish your hand first', 'nor out of the High Roller Room');
do $$ declare t bigint := pg_temp.tid('main', 'blackjack'); w text; begin
  for i in 1 .. 6 loop
    select x into w from pg_temp.who() x where (public.casino_my_seat(pg_temp.u(x), 'blackjack')).id = (public.casino_bj_turn(t, 1)).id;
    perform public.casino_bj_move(pg_temp.u(w), 'stand');
  end loop;
end $$;
select pg_temp.check((select jsonb_object_agg(w, pg_temp.got(w)) from pg_temp.who() w)
  = '{"main": 100, "high": 66000, "vegas": 5100, "evil": 4900, "tenm": 100000, "caught": 6860}',
  'same win, each at their own room''s odds: ' || (select jsonb_object_agg(w, pg_temp.got(w)) from pg_temp.who() w)::text);
select pg_temp.rooms_ok('after the hand');
select pg_temp.books('blackjack');
-- between hands the room can change; the seat stays, and the new room's rules count from the next bet
select pg_temp.me('high'), public.casino_room('main');
select pg_temp.check(pg_temp.tid('high', 'blackjack') = pg_temp.tid('main', 'blackjack'), 'changing room doesn''t stand you up');
update public.casino_tables set phase_at = now() - interval '1 minute' where id = pg_temp.tid('main', 'blackjack');
select pg_temp.check(pg_temp.err('high', 'public.casino_bj_bet(50001)') like '%1 to 50,000%', 'back on the main floor: 50,000 at most');
select pg_temp.me('high'), public.casino_room('high');
-- gone for 90 s: stood up like anybody, whoever's room it is
update public.casino_seats set last_seen = now() - interval '95 seconds' where user_id = pg_temp.u('tenm') and left_at is null;
select pg_temp.me('main'), public.casino_bj_state();
select pg_temp.check(pg_temp.tid('tenm', 'blackjack') is null, 'the Club member who closed his tab is off the table');
select pg_temp.me('tenm'), public.casino_sit('blackjack', false, pg_temp.tid('main', 'blackjack'));
select pg_temp.check(pg_temp.tid('tenm', 'blackjack') = pg_temp.tid('main', 'blackjack'), 'and back in the same table');

-- ---------- the races: one race, everybody's ticket at their own terms ----------
do $$ declare w text; begin
  for w in select pg_temp.who() loop perform pg_temp.me(w); perform public.casino_sit('race', false); perform public.casino_race_state(); end loop;
end $$;
select pg_temp.check((select count(distinct pg_temp.tid(w, 'race')) from pg_temp.who() w) = 1, 'the races: everybody at one table');
select pg_temp.check(pg_temp.err('main', $q$public.casino_race_add_bet('win', array[1], 50001)$q$) like '%1 to 50,000%', 'race, main: the cap');
select pg_temp.check(pg_temp.err('vegas', $q$public.casino_race_add_bet('win', array[1], 4999)$q$) like '%Vegas is 5,000', 'race, Vegas: the minimum');
select pg_temp.check(pg_temp.err('tenm', $q$public.casino_race_add_bet('win', array[1], 99999)$q$) like '%a diamond (100,000)', 'race, the Club: the minimum');
select pg_temp.mark();
do $$ declare x record; begin
  for x in select * from (values ('main', 100), ('high', 60000), ('vegas', 5000), ('evil', 5000), ('tenm', 100000), ('caught', 7000)) v(w, n) loop
    perform pg_temp.me(x.w); perform public.casino_race_add_bet('win', array[1], x.n);
  end loop;
end $$;
-- ---------- thrown out of Vegas and Evil Picky's while the race is still going (lost at another game) ----------
select public.casino_race_resolve(pg_temp.tid('main', 'race'), array[1, 2, 3, 4, 5, 6], 1);
create temp table race as select r from public.casino_tables t, jsonb_array_elements(t.state->'results') r where t.id = pg_temp.tid('main', 'race');
select public.casino_apply(pg_temp.u('vegas'), 'test', -(pg_temp.bal('vegas') - 50000), null);
select public.casino_apply(pg_temp.u('evil'), 'test', -(pg_temp.bal('evil') - 50000), null);
select pg_temp.check(pg_temp.room('vegas') = 'main' and pg_temp.room('evil') = 'main', 'both are back on the main floor');
select pg_temp.check(pg_temp.tid('vegas', 'race') = pg_temp.tid('main', 'race'), 'and still at the race');
update public.casino_tables set phase_at = now() - interval '1 second' where id = pg_temp.tid('main', 'race');
update before set b = pg_temp.bal(who) where who in ('vegas', 'evil');
select pg_temp.me('main'), public.casino_race_state();
do $$ declare x record; pay bigint; stake bigint; pct int; want bigint; begin
  for x in select v.w, v.pct, r from (values ('main', 0), ('high', 10), ('vegas', 2), ('evil', -2), ('tenm', 0), ('caught', -2)) v(w, pct)
             join race on (r->>'uid')::uuid = pg_temp.u(v.w) loop
    pay := (x.r->>'payout')::bigint; stake := (x.r->>'bet')::bigint;
    want := case when x.pct >= 0 then ceil((pay - stake) * x.pct / 100.0) else -floor((pay - stake) * -x.pct / 100.0) end;
    perform pg_temp.check(pay > stake, x.w || ' won');
    perform pg_temp.check((x.r->>'bonus')::bigint = want, x.w || ': the result shows ' || (x.r->>'bonus') || ', want ' || want);
    -- vegas and evil were marked after the ticket was paid for, the others before
    perform pg_temp.check(pg_temp.got(x.w) = pay + want - case when x.w in ('vegas', 'evil') then 0 else stake end,
      x.w || ' got ' || pg_temp.got(x.w) || ' for a payout of ' || pay || ' at ' || x.pct || '%');
  end loop;
end $$;
select pg_temp.books('race');
-- the next ticket is a main floor ticket
select pg_temp.check((select (l.note->>'room') from public.casino_ledger l where l.user_id = pg_temp.u('vegas') and l.game = 'race' and delta > 0) = 'vegas', 'paid as a Vegas ticket');
update public.casino_tables set phase_at = now() - interval '1 second' where id = pg_temp.tid('main', 'race');
select pg_temp.check(pg_temp.err('vegas', $q$public.casino_race_add_bet('win', array[1], 1)$q$) is null, 'and now 1 chip is enough: ' || coalesce(pg_temp.err('vegas', 'public.casino_race_state()'), ''));
select pg_temp.check(public.casino_diamond_bonus(pg_temp.u('vegas'), 'race', 1000, '{}') = 0, 'no Vegas odds on it');
select pg_temp.me('vegas'), public.casino_race_cancel(0);
-- a bet from before the migration has no room on it: the player's room at the payout, as it was
select pg_temp.me('caught'), public.casino_race_add_bet('win', array[1], 5000);
update public.casino_seats set bet_room = null where user_id = pg_temp.u('caught') and game = 'race' and left_at is null;
select pg_temp.mark();
select public.casino_race_resolve(pg_temp.tid('caught', 'race'), array[1, 2, 3, 4, 5, 6], 1);
create temp table race2 as select r from public.casino_tables t, jsonb_array_elements(t.state->'results') r where t.id = pg_temp.tid('caught', 'race');
update public.casino_tables set phase_at = now() - interval '1 second' where id = pg_temp.tid('caught', 'race');
select public.casino_race_state();
select pg_temp.check(pg_temp.got('caught') = (r->>'payout')::bigint + (r->>'bonus')::bigint and (r->>'bonus')::bigint < 0, 'an old bet settles by his room') from race2;

-- ---------- hold'em: one rule for everybody, 400 to 10,000 ----------
select pg_temp.set_bal('vegas', 400000), pg_temp.set_bal('evil', 400000);
select pg_temp.me('vegas'), public.casino_vip_accept();
update public.casino_vip set status = 'evil' where user_id = pg_temp.u('evil');
select pg_temp.me('evil'), public.casino_room('evil');
select pg_temp.rooms_ok('before hold''em');
do $$ declare w text; begin
  for w in select pg_temp.who() loop perform pg_temp.me(w); perform public.casino_sit('holdem', false); end loop;
end $$;
select pg_temp.check((select count(distinct pg_temp.tid(w, 'holdem')) from pg_temp.who() w) = 1, 'hold''em: everybody at one table');
do $$ declare w text; begin
  for w in select pg_temp.who() loop
    perform pg_temp.check(pg_temp.err(w, 'public.casino_holdem_buyin(399)') like '%at least 400', w || ': 399 is too little');
    perform pg_temp.check(pg_temp.err(w, 'public.casino_holdem_buyin(10001)') like '%400 to 10,000%', w || ': 10,001 is too much');
  end loop;
end $$;
select pg_temp.mark();
-- the bigger rooms buy in first: nobody is dealt in until two have chips, so the last two start the hand
do $$ declare x record; begin
  for x in select * from (values ('tenm', 400), ('vegas', 9000)) v(w, n) loop
    perform pg_temp.me(x.w); perform public.casino_holdem_buyin(x.n);
  end loop;
end $$;
select pg_temp.check(pg_temp.got('tenm') = -400 and pg_temp.got('vegas') = -9000, 'the Club buys in for 400, Vegas for 9,000');
-- a hand is on: the next one waits for it, and a top up of 1,000 is fine in Vegas after it
do $$ declare w text; begin
  foreach w in array array['main', 'high', 'evil', 'caught'] loop perform pg_temp.me(w); perform public.casino_holdem_buyin(10000); end loop;
end $$;
select pg_temp.check((select count(*) from public.casino_holdem_nl_players p join public.casino_seats s on s.id = p.seat_id
  where s.table_id = pg_temp.tid('main', 'holdem') and s.left_at is null and p.in_hand) = 2, 'the four who came mid-hand wait for the next one');
select pg_temp.me('tenm'), public.casino_holdem_stand();
update public.casino_tables set phase_at = now() + interval '1 minute' where id = pg_temp.tid('main', 'holdem');   -- hold the pause between hands
select pg_temp.check((select phase from public.casino_tables where id = pg_temp.tid('main', 'holdem')) not in ('preflop', 'flop', 'turn', 'river'), 'between hands');
do $$ declare s bigint := (public.casino_my_seat(pg_temp.u('vegas'), 'holdem')).riding; begin
  perform pg_temp.check(pg_temp.err('vegas', format('public.casino_holdem_buyin(%s)', 10001 - s)) like '%400 to 10,000%', 'never over 10,000');
  perform pg_temp.check(pg_temp.err('vegas', format('public.casino_holdem_buyin(%s)', 10000 - s)) is null, 'a top up under the Vegas minimum is fine');
end $$;
-- everybody cashes out: chip for chip, no room's odds
do $$ declare w text; begin
  for k in 1 .. 3 loop for w in select pg_temp.who() loop perform pg_temp.me(w); perform public.casino_holdem_stand(); end loop; end loop;
end $$;
select pg_temp.check((select sum(pg_temp.got(w)) from pg_temp.who() w) = 0, 'hold''em is zero-sum across rooms');
select pg_temp.check(not exists (select 1 from public.casino_ledger where game = 'holdem' and note ? 'diamond_bonus'), 'no room or tier money in hold''em');
select pg_temp.rooms_ok('after hold''em');
-- Picky's bots, from every room
do $$ declare w text; begin
  for w in select pg_temp.who() loop
    perform pg_temp.check(pg_temp.err(w, 'public.casino_holdem_solo(2, 1000)') is null, w || ' plays the bots for 1,000');
    perform pg_temp.me(w); perform public.casino_holdem_stand();
  end loop;
end $$;
select pg_temp.books('hold''em');

-- ---------- a solo table still needs "Let in"; the guest keeps his own room ----------
do $$ declare w text; begin for w in select pg_temp.who() loop perform pg_temp.me(w); perform public.casino_leave('blackjack'); end loop; end $$;
select pg_temp.me('vegas'), public.casino_sit('blackjack', true), public.casino_here('blackjack');
select pg_temp.check(pg_temp.err('main', format('public.casino_sit(''blackjack'', false, %s)', pg_temp.tid('vegas', 'blackjack'))) = 'casino: table full', 'no walking up to a solo table');
-- since 20261229030000 a solo table takes who the host's room takes: main can't ask Vegas, Vegas can ask main
select pg_temp.me('main');
select pg_temp.check((select x->>'why_not' = 'Vegas is invitation only' and x->>'room' = 'vegas' from jsonb_array_elements(public.casino_here('lobby')->'playing') x where x->>'game' = 'blackjack'), 'main can''t ask a Vegas guest');
select pg_temp.check(pg_temp.err('main', format('public.casino_join_table(%s)', pg_temp.tid('vegas', 'blackjack'))) = 'casino: can''t join: Vegas is invitation only', 'and is told why');
select pg_temp.me('vegas'), public.casino_leave('blackjack');
select pg_temp.me('main'), public.casino_sit('blackjack', true), public.casino_here('blackjack');
select pg_temp.me('vegas');
select public.casino_join_table(pg_temp.tid('main', 'blackjack'));
select pg_temp.me('main');
select pg_temp.check(public.casino_join_answer((select max(id) from public.casino_join_requests), true)->'answered' @> '{"status": "seated"}', 'let in');
select pg_temp.check(pg_temp.tid('main', 'blackjack') = pg_temp.tid('vegas', 'blackjack') and pg_temp.room('vegas') = 'vegas', 'at the main floor player''s table, still in Vegas');
select pg_temp.check(pg_temp.err('main', 'public.casino_room(''vegas'')') like '%invitation only%', 'and no Vegas door for the host');
select pg_temp.check(pg_temp.err('vegas', 'public.casino_bj_bet(50001)') = 'casino: bets at this table are 1 to 50,000', 'the host''s limits for the guest');
select pg_temp.check(pg_temp.err('main', 'public.casino_bj_bet(1)') is null, 'a 1 chip bet is fine');

-- ---------- the caught player: he sits anywhere, his room stays Evil Picky's ----------
select pg_temp.me('caught'), public.casino_sit('blackjack', false, pg_temp.tid('vegas', 'blackjack'));
select pg_temp.check(pg_temp.tid('caught', 'blackjack') = pg_temp.tid('vegas', 'blackjack') and pg_temp.room('caught') = 'evil', 'next to a Vegas guest, still Evil');
select pg_temp.check(public.casino_diamond_bonus(pg_temp.u('caught'), 'blackjack', 20000, '{}') < 0, 'still 2% less on a win');
select pg_temp.check(public.casino_evil_only(pg_temp.u('caught')) and pg_temp.err('caught', 'public.casino_room(''vegas'')') like '%invitation only%', 'still no Vegas');
select 'play_together: all passed';
