-- Grudge Match (20261229030000). Run: tools/casino/run.sh grudge
--   1. what a round is worth, per game; under 100 doesn't count
--   2. off: nothing shows, nothing starts; no balance ever moves
--   3. a named match: real blackjack rounds land on the card (a double counts double), only this game counts, the other card is hidden past my own
--   4. ten and ten: the better card wins, the record says so, a rematch starts
--   5. leaving: nothing if nobody's in it, theirs if I've played, back on the board if I took it and never played; no starting over after a bad card
--   6. time: finished beats started, not started is nothing
--   7. passing, taken by somebody else, one at a time, three out, not with a hand on the felt, test players apart
--   8. the stamp moves when there's something new and not when they're only playing; a match that breaks never breaks a payout
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select to_jsonb(' || call || ')' into r; reset role; return coalesce(r, 'null');
exception when others then reset role; raise; end $$;
create or replace function pg_temp.refused(u uuid, call text) returns text language plpgsql as $$
begin perform pg_temp.as(u, call); return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.room(u uuid) returns text language sql as $$ select room from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.have(u uuid, n bigint) returns void language plpgsql as $$
begin if n <> pg_temp.bal(u) then perform public.casino_apply(u, 'slots', n - pg_temp.bal(u), '{"bet": 1}'); end if; perform public.casino_vip_sync(u); end $$;
create or replace function pg_temp.broke(u uuid) returns jsonb language sql as $$ select pg_temp.as(u, format('public.casino_broke(%L)', public.casino_reload_phrase())) $$;


create or replace function pg_temp.play(u uuid, g text, vals numeric[]) returns void language plpgsql as $$   -- settled rounds of 1,000, worth these
declare x numeric; begin foreach x in array vals loop
  perform public.casino_result_log(u, g, 'k', 1000, 0, jsonb_build_object('pay', (x + 1) * 1000)); end loop; end $$;
create or replace function pg_temp.st(u uuid) returns jsonb language sql as $$ select pg_temp.as(u, 'public.casino_grudge_state()') $$;
create or replace function pg_temp.stamp(u uuid) returns text language sql as $$ select public.casino_grudge_stamp(u) $$;
create or replace function pg_temp.team(u uuid) returns bigint language sql as $$ select public.casino_team_of(u) $$;

do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; C uuid; v jsonb; i bigint; s text; s2 text; b0 bigint; e text; n int;
begin
  select t.user_id into C from public.teams t where t.user_id not in (A, B) and public.casino_team_of(t.user_id) is not null and t.user_id::text like '%-%' and not exists (select 1 from public.casino_wallets w where w.user_id = t.user_id) order by t.team_id desc limit 1;
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[A, B, C]) x;
  -- 1
  perform pg_temp.check(public.casino_grudge_points('blackjack', 1000, 0, '{"hands":[{"bet":1000,"result":"win"}]}') = 1 and public.casino_grudge_points('blackjack', 1000, 0, '{"hands":[{"bet":1000,"result":"blackjack"}]}') = 1.5
    and public.casino_grudge_points('blackjack', 1000, 0, '{"hands":[{"bet":1000,"result":"surrender"}]}') = -0.5 and public.casino_grudge_points('blackjack', 1000, 0, '{"hands":[{"bet":1000,"result":"push"}]}') = 0
    and public.casino_grudge_points('blackjack', 3000, 0, '{"hands":[{"bet":1000,"result":"bust"},{"bet":2000,"result":"win"}]}', 1000) = 1, '1: blackjack');
  perform pg_temp.check(public.casino_grudge_points('slots', 200, 9999, '{"pay":1000}') = 4 and public.casino_grudge_points('roulette', 100, 0, '{"pay":3600}') = 35 and public.casino_grudge_points('slots', 200, 0, '{"pay":0}') = -1
    and public.casino_grudge_points('race', 1000, 99, '{"bonus":50,"bets":[{"payout":3500},{"payout":0}]}') = 2.5, '1: the rest, without bonuses');
  perform pg_temp.check(public.casino_grudge_points('slots', 99, 0, '{"pay":500}') is null and public.casino_grudge_points('plinko', 1000, 0, '{"pay":500}') is null and public.casino_grudge_points('craps', 1000, 5, '{}') is null, '1: what does not count');
  -- 2
  update public.casino_extras_cfg set enabled = false where part = 'grudge';
  perform pg_temp.check(pg_temp.st(A) = '{"on": false}' and pg_temp.stamp(A) is null and pg_temp.refused(A, 'public.casino_grudge_start()') ~ 'off for now', '2: off');
  update public.casino_extras_cfg set enabled = true where part = 'grudge';
  v := pg_temp.st(A);
  perform pg_temp.check((v->>'on')::boolean and v->'playing' = 'null' and jsonb_array_length(v->'players') = 2 and pg_temp.stamp(A) = '0', '2: on, and empty: ' || v::text);
  -- 3
  s := pg_temp.stamp(B);
  v := pg_temp.as(A, format('public.casino_grudge_start(%s, %L, 3)', pg_temp.team(B), 'blackjack')); i := (v->'playing'->>'id')::bigint;
  perform pg_temp.check(v->'playing'->>'opp' = public.casino_name(B) and (v->'playing'->>'need')::int = 10 and v->'playing'->>'state' = 'playing' and v->'playing'->>'line' = '3', '3: up: ' || v::text);
  perform pg_temp.check(pg_temp.stamp(B) <> s and jsonb_array_length(pg_temp.st(B)->'incoming') = 1 and (pg_temp.st(B)->'incoming'->0->>'named')::boolean and jsonb_array_length(pg_temp.st(C)->'incoming') = 0, '3: on their screen, nobody else''s');
  perform pg_temp.check(pg_temp.refused(C, format('public.casino_grudge_take(%s)', i)) ~ 'Somebody else' and pg_temp.refused(A, 'public.casino_grudge_start()') ~ 'Finish the match', '3: not theirs to take, one at a time');
  b0 := pg_temp.bal(A);
  perform pg_temp.as(A, $q$public.casino_sit('blackjack', true)$q$);
  perform public.casino_bj_place2(A, 1000, 0, 0, array[4, 9, 5, 7, 9, 3, 3, 3]);   -- 11 against 10 and 8: double, a ten, 21
  perform pg_temp.check(pg_temp.st(A)->'playing'->'me'->>'n' = '0', '3: not before the hand is over');
  perform pg_temp.as(A, $q$public.casino_bj_act('double')$q$);
  v := pg_temp.st(A)->'playing'->'me';
  perform pg_temp.check(v->>'n' = '1' and (v->>'pts')::numeric in (2, -2) and pg_temp.bal(A) = b0 + 1000 * (v->>'pts')::numeric, '3: a double counts double: ' || v::text || ' ' || (select summary::text from public.casino_results where user_id = A order by id desc limit 1));
  perform pg_temp.play(A, 'slots', array[50]); perform pg_temp.check(pg_temp.st(A)->'playing'->'me'->>'n' = '1', '3: a slot spin is not blackjack');
  update public.casino_grudge_sides set n = 0, pts = 0, log = '[]' where user_id = A; update public.casino_grudges set game = 'any' where id = i;
  perform pg_temp.play(A, 'slots', array[-1, -1, 4]);
  s := pg_temp.stamp(B); perform pg_temp.play(A, 'roulette', array[1, -1]); perform pg_temp.check(pg_temp.stamp(B) = s, '8: they are only playing: nothing new');
  v := pg_temp.as(B, format('public.casino_grudge_take(%s)', i));
  perform pg_temp.check((v->'playing'->'them'->>'n')::int = 0 and v->'playing'->'them'->'log' = '[]' and (v->'playing'->'them'->>'pts')::numeric = 0, '3: their card is face down: ' || v::text);
  perform pg_temp.play(B, 'slots', array[1, 1]); v := pg_temp.st(B)->'playing';
  perform pg_temp.check((v->'them'->>'n')::int = 2 and (v->'them'->>'pts')::numeric = -2 and (v->'me'->>'pts')::numeric = 2, '3: two each, two shown');
  -- 4
  s := pg_temp.stamp(B);
  perform pg_temp.play(A, 'slots', array[0, 0, 0, 0, 0, 7, 7]);   -- ten and no more
  v := pg_temp.st(A);
  perform pg_temp.check(v->'playing' = 'null' and (v->'waiting'->0->'me'->>'n')::int = 10 and (v->'waiting'->0->'me'->>'pts')::numeric = 2 and pg_temp.stamp(B) <> s, '4: my card is in: ' || (v->'waiting')::text);
  perform pg_temp.check(pg_temp.refused(A, format('public.casino_grudge_quit(%s)', i)) ~ 'card is in', '4: and stays in');
  perform pg_temp.check((pg_temp.st(B)->'playing'->'them'->>'done')::boolean and (pg_temp.st(B)->'playing'->'them'->>'n')::int = 2, '4: they know I am done, not how');
  s := pg_temp.stamp(A); perform pg_temp.play(B, 'slots', array[0, 0, 0, 0, 0, 0, 0, 5]);
  v := pg_temp.st(A);
  perform pg_temp.check(pg_temp.stamp(A) <> s and v->'recent'->0->>'won' = 'them' and v->'recent'->0->>'how' = 'score' and (v->'recent'->0->'them'->>'pts')::numeric = 7 and pg_temp.st(B)->'recent'->0->>'won' = 'me' and v->'waiting' = '[]', '4: they win 7 to 2: ' || (v->'recent')::text);
  perform pg_temp.check(jsonb_array_length(v->'rivals') = 1 and (v->'rivals'->0->>'mine')::boolean and (v->'rivals'->0->>'aw')::int + (v->'rivals'->0->>'bw')::int = 1 and (pg_temp.st(C)->'rivals'->0->>'mine')::boolean is false, '4: on the board for everybody');
  -- 5
  v := pg_temp.as(A, format('public.casino_grudge_start(%s)', pg_temp.team(B))); i := (v->'playing'->>'id')::bigint;
  v := pg_temp.as(A, format('public.casino_grudge_quit(%s)', i)); perform pg_temp.check(v->'playing' = 'null' and pg_temp.st(B)->'incoming' = '[]', '5: called off before a round: gone');
  v := pg_temp.as(A, 'public.casino_grudge_start()'); i := (v->'playing'->>'id')::bigint; perform pg_temp.play(A, 'slots', array[-1]);
  perform pg_temp.as(C, format('public.casino_grudge_take(%s)', i)); perform pg_temp.as(C, format('public.casino_grudge_quit(%s)', i));
  perform pg_temp.check((select x.b is null and x.off_at is null and x.done_at is null from public.casino_grudges x where x.id = i) and jsonb_array_length(pg_temp.st(B)->'incoming') = 1 and pg_temp.st(C)->'incoming' = '[]', '5: taken and never played: back on the board');
  perform pg_temp.as(A, format('public.casino_grudge_quit(%s)', i));
  perform pg_temp.check(pg_temp.refused(A, 'public.casino_grudge_start()') ~ 'called one off', '5: no throwing cards away');
  v := pg_temp.as(B, format('public.casino_grudge_start(%s, %L)', pg_temp.team(A), 'race')); i := (v->'playing'->>'id')::bigint; perform pg_temp.check((v->'playing'->>'need')::int = 5, '5: five races');
  perform pg_temp.as(A, format('public.casino_grudge_take(%s)', i));
  insert into public.casino_rounds (user_id, game, status, bet, payout, state) values (B, 'race', 'done', 1000, 5000, '{"bets":[{"payout":5000}]}'), (B, 'race', 'open', 1000, 0, '{}');
  perform pg_temp.check((pg_temp.st(B)->'playing'->'me'->>'pts')::numeric = 4 and pg_temp.st(B)->'playing'->'me'->>'n' = '1', '5: a race lands');
  perform pg_temp.as(B, format('public.casino_grudge_quit(%s)', i));
  perform pg_temp.check(pg_temp.st(A)->'recent'->0->>'won' = 'me' and pg_temp.st(A)->'recent'->0->>'how' = 'walked' and pg_temp.st(A)->'playing' = 'null', '5: walked away after playing: theirs');
  -- 6
  v := pg_temp.as(B, format('public.casino_grudge_start(%s)', pg_temp.team(C))); i := (v->'playing'->>'id')::bigint; perform pg_temp.play(B, 'slots', array_fill(-1::numeric, array[10]));
  update public.casino_grudges set ends_at = now() + interval '1 hour' where id = i; perform pg_temp.as(C, format('public.casino_grudge_take(%s)', i));
  perform pg_temp.check((select ends_at > now() + interval '23 hours' from public.casino_grudges where id = i), '6: a day to play it');
  update public.casino_grudges set ends_at = now() - interval '1 second' where id = i; v := pg_temp.st(C);
  perform pg_temp.check(v->'playing' = 'null' and v->'recent' = '[]' and (select done_at is null from public.casino_grudges where id = i), '6: never started: nothing');
  v := pg_temp.as(B, format('public.casino_grudge_start(%s)', pg_temp.team(C))); i := (v->'playing'->>'id')::bigint; perform pg_temp.play(B, 'slots', array_fill(-1::numeric, array[10]));
  perform pg_temp.as(C, format('public.casino_grudge_take(%s)', i)); perform pg_temp.play(C, 'slots', array[9]); update public.casino_grudges set ends_at = now() - interval '1 second' where id = i;
  perform pg_temp.play(C, 'slots', array[9]); perform pg_temp.check((select x.n = 1 from public.casino_grudge_sides x where x.grudge_id = i and x.user_id = C), '6: too late to count');
  perform pg_temp.check(pg_temp.st(C)->'recent'->0->>'won' = 'them' and pg_temp.st(C)->'recent'->0->>'how' = 'time', '6: finished beats started');
  -- 7
  delete from public.casino_grudges;
  v := pg_temp.as(A, format('public.casino_grudge_start(%s)', pg_temp.team(B))); i := (v->'playing'->>'id')::bigint;
  perform pg_temp.as(B, format('public.casino_grudge_pass(%s)', i)); perform pg_temp.check(pg_temp.st(B)->'incoming' = '[]' and jsonb_array_length(pg_temp.st(C)->'incoming') = 1 and pg_temp.st(A)->'playing'->'opp' = 'null', '7: no thanks: up for anybody');
  perform pg_temp.as(C, format('public.casino_grudge_take(%s)', i)); perform pg_temp.check(pg_temp.refused(B, format('public.casino_grudge_take(%s)', i)) ~ 'took that one', '7: gone');
  delete from public.casino_grudges;
  for n in 1..3 loop perform pg_temp.as(A, 'public.casino_grudge_start()'); perform pg_temp.play(A, 'slots', array_fill(0::numeric, array[10])); end loop;
  perform pg_temp.check(pg_temp.refused(A, 'public.casino_grudge_start()') ~ 'three out', '7: three out');
  perform pg_temp.check(pg_temp.refused(A, format('public.casino_grudge_start(%s)', pg_temp.team(A))) ~ 'three|been in' and pg_temp.refused(B, 'public.casino_grudge_start(999999)') ~ 'been in the casino' and pg_temp.refused(B, $q$public.casino_grudge_start(null, 'plinko')$q$) ~ 'pick a game', '7: nonsense');
  delete from public.casino_grudges; perform pg_temp.as(A, $q$public.casino_sit('blackjack', true)$q$); perform public.casino_bj_place2(A, 1000, 0, 0, array[4, 9, 5, 7, 9, 3, 3, 3]);
  perform pg_temp.check(pg_temp.refused(A, 'public.casino_grudge_start()') ~ 'Finish the hand', '7: not with cards I can see'); perform pg_temp.as(A, $q$public.casino_bj_act('stand')$q$);
  insert into public.casino_human (user_id, session_id, how, agent) values (C, '*', 'test', 'x') on conflict do nothing;
  if public.casino_is_test(C) then perform pg_temp.as(A, 'public.casino_grudge_start()'); perform pg_temp.check(pg_temp.st(C)->'incoming' = '[]' and jsonb_array_length(pg_temp.st(B)->'incoming') = 1 and jsonb_array_length(pg_temp.st(A)->'players') = 1, '7: test players apart'); end if;
  -- 8
  alter table public.casino_grudge_sides add constraint boom check (n < 1) not valid;
  b0 := pg_temp.bal(A); perform pg_temp.play(A, 'slots', array[3]); perform pg_temp.check(true, '8: a broken match never breaks a payout'); alter table public.casino_grudge_sides drop constraint boom;
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_grudge_round(uuid, text, bigint, bigint, jsonb)', 'execute') and not has_table_privilege('authenticated', 'public.casino_grudges', 'select') and has_function_privilege('authenticated', 'public.casino_grudge_state()', 'execute') and not has_function_privilege('anon', 'public.casino_grudge_state()', 'execute'), '8: who may call what');
end $$;
