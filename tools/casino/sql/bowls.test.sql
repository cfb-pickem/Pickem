-- Bowl rooms + bowl bonuses (20261213073000) on a mocked live-game feed. Run: tools/casino/run.sh bowls
--   0 live bowls: nothing themed, no bonus, can't enter a room
--   1 live bowl : it is the main floor; its bonus pays pct of the net win on a roll < chance,
--                 capped per win, per player per bowl, and by the giveaway budget; logged
--   2+ live     : featured = closest score (ties: later kickoff); a picked room wins over the
--                 main floor; bonuses come only from the room you're in; a room that goes
--                 final falls back to the main floor; CFP bowls are rooms too
--   the real trigger fires about chance_pct of the time; the RTP CHECK refuses a juiced row;
--   grants; books balance
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.as_call(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user(u);
  set local role authenticated;
  execute 'select ' || call into r;
  reset role;
  return r;
end $$;
-- A winning slots payout for u: bet b, paid p (net p - b). Returns the ledger row.
create or replace function pg_temp.win(u uuid, b bigint, p bigint) returns public.casino_ledger language plpgsql as $$
declare r public.casino_ledger;
begin
  perform public.casino_apply(u, 'slots', -b, jsonb_build_object('bet', b, 'kind', 'bet'));
  perform public.casino_apply(u, 'slots', p, jsonb_build_object('bet', b));
  select * into r from public.casino_ledger where user_id = u and game = 'slots' order by id desc limit 1;
  return r;
end $$;
create or replace function pg_temp.live(gid bigint, bowl text, kind text, a int, h int, ko text) returns void language sql as $$
  insert into public.bowlmania_games (game_id, season, bowl, kind, away, home) values (gid, 2026, bowl, kind, 'Away U', 'Home St')
    on conflict (game_id) do nothing;
  insert into public.all_games ("GameId", cfb_season, "Status", "AwayPts", "HomePts", "Period", "Clock", "Start (CT)", "Away", "Home")
    values (gid, 2026, 'in_progress', a, h, 2, '7:12', ko, 'Away U', 'Home St')
    on conflict ("GameId") do update set "Status" = 'in_progress', "AwayPts" = a, "HomePts" = h, "Start (CT)" = ko;
$$;
create or replace function pg_temp.books() returns void language plpgsql as $$
begin
  perform pg_temp.check(not exists (
    select 1 from public.casino_wallets w
     where w.balance < 0 or w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)),
    'wallets = ledger sums');
end $$;

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('22222222-2222-2222-2222-222222222222'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
reset role;
-- deterministic part: the bonus is paid by hand with a forced roll
alter table public.casino_ledger disable trigger casino_bowl_ledger;

-- ---------- 0 live bowls ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; v jsonb;
begin
  -- a bowl on the schedule that isn't on yet, and one that's over
  insert into public.bowlmania_games (game_id, season, bowl) values (90, 2026, 'Gator Bowl'), (91, 2026, 'Alamo Bowl');
  insert into public.all_games ("GameId", cfb_season, "Status", "AwayPts", "HomePts") values (90, 2026, 'scheduled', null, null), (91, 2026, 'final', 30, 3);
  v := pg_temp.as_call(L, 'public.casino_bowls()');
  perform pg_temp.check(v->'live' = '[]'::jsonb and v->>'current' is null, '0 live: nothing: ' || v::text);
  perform pg_temp.check(public.casino_bowl_pay(pg_temp.win(L, 100, 1000), 0) = 0, '0 live: no bonus');
  perform pg_temp.check(pg_temp.err($q$public.casino_bowl_enter(91)$q$) is not null, 'can''t enter a finished bowl (as postgres: no uid either)');
  perform casino_test.as_user(L);
  set local role authenticated;
  perform pg_temp.check(pg_temp.err('public.casino_bowl_enter(90)') like '%isn''t live%', 'can''t enter a bowl that hasn''t started');
  reset role;
end $$;
select 'bowls 0 live: passed';

-- ---------- 1 live bowl ----------
select pg_temp.live(101, 'Duke''s Mayo Bowl', 'bowl', 14, 10, '2026-12-27 11:00');
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; r public.casino_ledger; b0 bigint; paid bigint; n int;
begin
  v := pg_temp.as_call(L, 'public.casino_bowls()');
  perform pg_temp.check(jsonb_array_length(v->'live') = 1 and (v->>'current')::bigint = 101, '1 live: it is my room: ' || v::text);
  perform pg_temp.check(v->'live'->0->'bonus'->>'key' = 'mayo' and (v->'live'->0->>'featured')::boolean, 'Mayo Dunk, featured');
  perform pg_temp.check((v->'live'->0->>'away_pts')::int = 14 and v->'live'->0->>'clock' = '7:12', 'scores and clock carried');
  -- the roll decides: chance 20 -> rolls 0..19 pay, 20+ don't
  r := pg_temp.win(L, 100, 1000);                  -- net 900
  perform pg_temp.check(public.casino_bowl_pay(r, 20) = 0, 'roll 20 misses');
  b0 := (select balance from public.casino_wallets where user_id = L);
  paid := public.casino_bowl_pay(r, 19);
  perform pg_temp.check(paid = 36, 'roll 19 pays 4% of 900 = 36, got ' || paid);
  perform pg_temp.check((select balance from public.casino_wallets where user_id = L) = b0 + 36, 'wallet +36');
  select * into r from public.casino_ledger where user_id = L and game = 'bowl' order by id desc limit 1;
  perform pg_temp.check(r.note->>'bonus' = 'mayo' and r.note->>'bowl_game' = '101' and (r.note->>'net')::bigint = 900
                        and r.note->>'name' = 'Mayo Dunk', 'logged with bowl, bonus and net: ' || r.note::text);
  -- tiny wins still pay 1; losses and pushes pay nothing
  perform pg_temp.check(public.casino_bowl_pay(pg_temp.win(L, 100, 110), 0) = 1, 'net 10 -> at least 1');
  perform pg_temp.check(public.casino_bowl_pay(pg_temp.win(L, 100, 100), 0) = 0, 'a push is not a win');
  -- per-win cap
  perform public.casino_apply(L, 'test', 200000, '{}');
  perform pg_temp.check(public.casino_bowl_pay(pg_temp.win(L, 1000, 101000), 0) = 500, 'capped at 500 a win');
  -- per player per bowl cap (2,500): 37 + 500 so far
  n := 0;
  loop
    paid := public.casino_bowl_pay(pg_temp.win(L, 1000, 101000), 0);
    exit when paid < 500;
    n := n + 1;
  end loop;
  perform pg_temp.check(n = 3 and paid = 2500 - 37 - 500 - 1500, 'stops at 2,500 per bowl: ' || n || ' / ' || paid);
  perform pg_temp.check(public.casino_bowl_pay(pg_temp.win(L, 1000, 101000), 0) = 0, 'nothing past the bowl cap');
  perform pg_temp.check((select sum(delta) from public.casino_ledger where user_id = L and game = 'bowl') = 2500, 'bowl total = 2,500');
  -- the giveaway budget binds too
  update public.casino_giveaway_cfg set value = 0 where key = 'day_cap';
  perform pg_temp.check(public.casino_bowl_pay(pg_temp.win('22222222-2222-2222-2222-222222222222', 100, 1000), 0) = 0, 'budget spent: no bowl bonus');
  update public.casino_giveaway_cfg set value = 50000 where key = 'day_cap';
  -- not a game win
  perform public.casino_apply(L, 'blackjack', 500, '{"refund": "true"}');
  select * into r from public.casino_ledger where user_id = L order by id desc limit 1;
  perform pg_temp.check(public.casino_bowl_pay(r, 0) = 0, 'refunds don''t count');
  perform public.casino_apply(L, 'holdem', 500, '{}');
  select * into r from public.casino_ledger where user_id = L order by id desc limit 1;
  perform pg_temp.check(public.casino_bowl_pay(r, 0) = 0, 'hold''em (player vs player) doesn''t count');
  perform pg_temp.books();
end $$;
select 'bowls 1 live: passed';

-- ---------- 2+ live bowls ----------
select pg_temp.live(102, 'Famous Idaho Potato Bowl', 'bowl', 21, 20, '2026-12-27 14:30');
select pg_temp.live(103, 'College Football Playoff Quarterfinal at the Capital One Orange Bowl', 'cfp', 7, 28, '2026-12-31 18:00');
do $$
declare P uuid := '22222222-2222-2222-2222-222222222222'; Q uuid := '44444444-4444-4444-4444-444444444444'; v jsonb; r public.casino_ledger;
begin
  v := pg_temp.as_call(P, 'public.casino_bowls()');
  perform pg_temp.check(jsonb_array_length(v->'live') = 3, '3 live');
  perform pg_temp.check((v->'live'->0->>'game_id')::bigint = 102 and (v->'live'->0->>'featured')::boolean, 'featured = closest score (21-20)');
  perform pg_temp.check((v->>'current')::bigint = 102 and v->>'room' is null, 'main floor follows the featured bowl');
  perform pg_temp.check(v->'live'->2->'bonus'->>'key' = 'orange' and v->'live'->2->>'kind' = 'cfp', 'Orange Bowl room (CFP) is listed');
  -- main floor bonus = the featured bowl's
  r := pg_temp.win(P, 100, 600);
  perform public.casino_bowl_pay(r, 0);
  select * into r from public.casino_ledger where user_id = P and game = 'bowl' order by id desc limit 1;
  perform pg_temp.check(r.note->>'bonus' = 'potato' and r.note->>'bowl_game' = '102' and r.delta = 25, 'main floor paid Hot Potato 5% of 500: ' || r.note::text);
  -- pick the Mayo room: bonuses now come from it only
  v := pg_temp.as_call(P, 'public.casino_bowl_enter(101)');
  perform pg_temp.check((v->>'room')::bigint = 101 and (v->>'current')::bigint = 101, 'in the Mayo room');
  perform public.casino_bowl_pay(pg_temp.win(P, 100, 600), 0);
  select * into r from public.casino_ledger where user_id = P and game = 'bowl' order by id desc limit 1;
  perform pg_temp.check(r.note->>'bonus' = 'mayo' and r.note->>'bowl_game' = '101' and r.delta = 20, 'picked room paid Mayo Dunk 4%');
  -- Mayo Bowl ends: back to the main floor (the featured bowl), the pick is remembered but not live
  update public.all_games set "Status" = 'final' where "GameId" = 101;
  v := pg_temp.as_call(P, 'public.casino_bowls()');
  perform pg_temp.check((v->>'current')::bigint = 102 and jsonb_array_length(v->'live') = 2, 'finished room falls back to the featured bowl');
  perform pg_temp.check(pg_temp.err($q$pg_temp.as_call('22222222-2222-2222-2222-222222222222', 'public.casino_bowl_enter(101)')$q$) like '%isn''t live%', 'can''t re-enter a final');
  -- CFP room, then the main floor again
  v := pg_temp.as_call(P, 'public.casino_bowl_enter(103)');
  perform pg_temp.check((v->>'current')::bigint = 103, 'in the Orange Bowl room');
  v := pg_temp.as_call(P, 'public.casino_bowl_enter(null)');
  perform pg_temp.check(v->>'room' is null and (v->>'current')::bigint = 102, 'main floor again');
  -- ties on score: the later kickoff is featured
  update public.all_games set "AwayPts" = 10, "HomePts" = 10 where "GameId" in (102, 103);
  v := pg_temp.as_call(Q, 'public.casino_bowls()');
  perform pg_temp.check((v->>'current')::bigint = 103, 'tie on margin: later kickoff featured: ' || (v->>'current'));
  -- recent bonuses come back for the page's gag
  v := pg_temp.as_call(P, 'public.casino_bowls()');
  perform pg_temp.check(jsonb_array_length(v->'recent') = 2 and v->'recent'->0->>'bonus' = 'mayo', 'my recent bowl bonuses, newest first');
  perform pg_temp.check((select (x->>'mine')::bigint from jsonb_array_elements(v->'live') x where (x->>'game_id')::bigint = 102) = 25, 'my bonus total per bowl');
  perform pg_temp.books();
end $$;
select 'bowls 2+ live: passed';

-- ---------- the real trigger: fires about chance_pct of the time ----------
alter table public.casino_ledger enable trigger casino_bowl_ledger;
do $$
declare Q uuid := '44444444-4444-4444-4444-444444444444'; n int; i int;
begin
  perform public.casino_apply(Q, 'test', 100000, '{}');
  for i in 1..400 loop perform pg_temp.win(Q, 10, 110); end loop;   -- net 100 each, 4 a hit in the Orange room
  select count(*) into n from public.casino_ledger where user_id = Q and game = 'bowl';
  -- featured is 103 (Orange, 20% x 4%): expect 80 hits; 40..125 is > 5 sigma either way
  perform pg_temp.check(n between 40 and 125, 'trigger hit rate ~20%: ' || n || ' / 400');
  perform pg_temp.check((select bool_and(delta = 4 and note->>'bonus' = 'orange') from public.casino_ledger where user_id = Q and game = 'bowl'),
    'each hit paid 4% of 100 in the Orange room');
  perform pg_temp.books();
end $$;
select 'bowls trigger: passed';

-- ---------- the RTP guard and grants ----------
do $$
begin
  begin
    insert into public.casino_bowl_bonuses (key, name, line, hit, chance_pct, pct, cap) values ('juiced', 'x', 'x', 'x', 30, 4, 100);
    raise exception 'FAIL: a bonus worth more than +1%% RTP was accepted';
  exception when check_violation then null;
  end;
  perform pg_temp.check(not exists (select 1 from public.casino_bowl_bonuses where chance_pct * pct > 100), 'every shipped bonus <= +1%');
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_bowls()', 'execute'), 'members read bowls');
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_bowl_enter(bigint)', 'execute'), 'members pick rooms');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_bowl_pay(public.casino_ledger, integer)', 'execute'), 'pay is internal');
  perform pg_temp.check(not has_function_privilege('anon', 'public.casino_bowls()', 'execute'), 'anon can''t');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_bowls_public()', 'execute'), 'Picky''s view is service only');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_bowl_rooms', 'insert'), 'rooms only through the RPC');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_bowl_bonuses', 'update'), 'bonus table locked');
end $$;
select 'bowls guard + grants: passed';

-- ---------- what the score row reads (20261224050000) ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; g jsonb; ct timestamp := now() at time zone 'America/Chicago'; n integer;
begin
  update public.all_games set "Status" = 'void' where "GameId" in (select game_id from public.bowlmania_games);
  perform pg_temp.live(201, 'Alamo Bowl', 'bowl', 14, 10, to_char(ct - interval '1 hour', 'YYYY-MM-DD HH24:MI'));
  update public.all_games set status_name = 'STATUS_IN_PROGRESS', possession = 'home', is_red_zone = true, home_espn_id = 7,
         "SourceUpdatedAt" = now() - interval '10 minutes' where "GameId" = 201;
  g := pg_temp.as_call(L, 'public.casino_bowls()') #> '{live,0}';
  perform pg_temp.check((g->>'age')::int between 600 and 700 and g->>'down' is null and g->>'possession' = 'home', 'no situation yet: old score says so');
  -- the feed: ESPN has our home team (7) on the away side; a game that isn't a bowl is ignored
  n := public.casino_bowl_now_put('[{"id":"201","home":{"id":"9","abbr":"AWY"},"away":{"id":"7","abbr":"HOM"},"down":"3rd & 7 at HOM 38","play":"rush for 2"},
    {"id":"999999","home":{"id":"1","abbr":"A"},"away":{"id":"2","abbr":"B"}}]');
  perform pg_temp.check(n = 1, 'one bowl stored');
  g := pg_temp.as_call(L, 'public.casino_bowls()') #> '{live,0}';
  perform pg_temp.check(g->>'home_abbr' = 'HOM' and g->>'away_abbr' = 'AWY', 'abbreviations follow our home team');
  perform pg_temp.check(g->>'down' = '3rd & 7 at HOM 38' and g->>'last_play' = 'rush for 2' and (g->>'red_zone')::boolean, 'down and last play');
  perform pg_temp.check((g->>'age')::int < 30 and (g->>'away_pts')::int = 14, 'fresh again, score untouched');
  perform public.casino_bowl_now_put('[{"id":"201","home":{"id":"9","abbr":"AWY"},"away":{"id":"7","abbr":"HOM"}}]');
  perform pg_temp.check(pg_temp.as_call(L, 'public.casino_bowls()') #>> '{live,0,down}' is null, 'between plays: no down');
  perform pg_temp.check(public.casino_bowl_now_put(null) = 0 and public.casino_bowl_now_put('{}') = 0, 'nothing in, nothing out');
  -- next: today's kickoffs, soonest first; not tomorrow night's
  insert into public.bowlmania_games (game_id, season, bowl, away, home) values (202, 2026, 'Sun Bowl', 'A', 'B'), (203, 2026, 'Gator Bowl', 'C', 'D'), (204, 2026, 'Peach Bowl', 'E', 'F');
  insert into public.all_games ("GameId", cfb_season, "Status", "Start (CT)") values
    (202, 2026, 'scheduled', to_char(ct + interval '5 hours', 'YYYY-MM-DD HH24:MI')), (203, 2026, 'scheduled', to_char(ct + interval '2 hours', 'YYYY-MM-DD HH24:MI')),
    (204, 2026, 'scheduled', to_char(ct + interval '30 hours', 'YYYY-MM-DD HH24:MI'));
  v := pg_temp.as_call(L, 'public.casino_bowls()');
  perform pg_temp.check(jsonb_path_query_array(v, '$.next[*].game_id') = '[203, 202]', 'next: ' || (v->>'next'));
  perform pg_temp.check(v #>> '{next,0,kickoff}' = to_char(ct + interval '2 hours', 'YYYY-MM-DD"T"HH24:MI'), 'kickoff in Central time');
  -- final: stays up three hours
  update public.all_games set "Status" = 'final', "SourceUpdatedAt" = now() - interval '1 hour' where "GameId" = 201;
  v := pg_temp.as_call(L, 'public.casino_bowls()');
  perform pg_temp.check(v->'live' = '[]' and v #>> '{final,0,game_id}' = '201' and v->'room' is not null, 'just finished');
  update public.all_games set "SourceUpdatedAt" = now() - interval '4 hours' where "GameId" = 201;
  perform pg_temp.check(pg_temp.as_call(L, 'public.casino_bowls()')->'final' = '[]', 'old news');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_bowl_now_put(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.casino_bowl_now_put(jsonb)', 'execute'), 'only the feed writes');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_bowl_now', 'select'), 'table locked');
end $$;
select 'bowls scores: passed';
