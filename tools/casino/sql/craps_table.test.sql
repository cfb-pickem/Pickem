-- The craps table between rolls: the marker board and the shooter's count survive a round
-- that empties the felt (12-23: every field-only roll wiped them), and a take-down queues
-- behind a roll on the wallet instead of deadlocking with it.
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
\set P '''11111111-1111-1111-1111-111111111111'''
insert into public.casino_wallets (user_id, balance) values (:P, 100000) on conflict (user_id) do update set balance = 100000;
create function pg_temp.roll(b jsonb, d1 int, d2 int) returns jsonb language sql as $$
  select public.casino_craps_resolve('11111111-1111-1111-1111-111111111111', b, d1, d2) $$;
do $$
declare v jsonb; f jsonb := '[{"kind":"field","amount":10}]'; i int;
begin
  v := pg_temp.roll(f, 5, 6);                       -- a one-roll bet coming out: the round is over
  v := pg_temp.roll(f, 1, 2);
  perform pg_temp.check(v->'rolls' = '[[5,6],[1,2]]', 'the last round''s rolls stay on the board: ' || v::text);
  perform pg_temp.check(v->>'hand' = '2', 'same shooter, two rolls: ' || v::text);
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
  v := public.casino_craps_state();
  perform pg_temp.check(v->'rolls' = '[[5,6],[1,2]]' and v->>'hand' = '2' and v->'point' = 'null' and v->'bets' = '[]' and v->>'riding' = '0',
    'coming back to an empty table: ' || v::text);
  v := pg_temp.roll('[{"kind":"pass","amount":10}]', 2, 2);
  v := pg_temp.roll('[]', 2, 2);
  perform pg_temp.check(v->>'hand' = '4' and v->'point' = 'null', 'a made point keeps the dice: ' || v::text);
  v := pg_temp.roll('[{"kind":"pass","amount":10}]', 3, 3);
  for i in 1..25 loop v := pg_temp.roll('[]', 4, 4); end loop;
  perform pg_temp.check(v->>'hand' = '30' and jsonb_array_length(v->'rolls') = 20, 'a hand longer than the board: ' || (v->>'hand'));
end $$;
do $$
declare v jsonb;
begin
  v := pg_temp.roll('[{"kind":"place","num":8,"amount":12}]', 3, 4);
  perform pg_temp.check(v->>'hand' = '0', 'seven out, new shooter: ' || v::text);
  v := pg_temp.roll('[{"kind":"pass","amount":10}]', 3, 4);
  perform pg_temp.check(v->>'hand' = '1', 'a seven coming out keeps the dice: ' || v::text);
  -- a table from before this migration (no count) keeps playing; the page counts its list
  insert into public.casino_rounds (user_id, game, status, bet, state)
  values ('11111111-1111-1111-1111-111111111111', 'craps', 'open', 10, '{"point":6,"bets":[{"k":"pass","n":null,"a":10,"o":0}],"rolls":[[3,3]]}');
  v := pg_temp.roll('[]', 1, 1);
  perform pg_temp.check(v->'hand' = 'null' and v->'rolls' = '[[3,3],[1,1]]' and v->>'riding' = '10', 'an old table: ' || v::text);
  v := pg_temp.roll('[]', 3, 4);
  perform pg_temp.check(v->>'hand' = '0', 'and counts from its seven out: ' || v::text);
  -- a table for the race below
  v := pg_temp.roll('[{"kind":"pass","amount":10}]', 3, 3);
  v := pg_temp.roll('[{"kind":"place","num":8,"amount":12}]', 1, 1);
end $$;

-- The field pays double (3 times the bet back) on 2 and on 12, as the felt says.
do $$
declare v jsonb; d int[];
begin
  foreach d slice 1 in array array[[1, 1, 30], [6, 6, 30], [1, 2, 20], [5, 6, 20], [2, 3, 0]] loop
    v := public.casino_craps_apply_roll('{"point":null,"bets":[{"k":"field","n":null,"a":10,"o":0}]}', d[1], d[2]);
    perform pg_temp.check((v->>'ret')::int = d[3], format('field on %s+%s: %s', d[1], d[2], v));
  end loop;
end $$;

-- One tab holds the wallet (as a roll does first), another takes a bet down, then the first wants the round.
do $$
declare c text := format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1),
          current_setting('port'), current_database()); r text;
begin
  perform dblink_connect('roll', c); perform dblink_connect('down', c);
  perform dblink_exec('roll', 'begin');
  perform * from dblink('roll', $q$select 1 from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111' for update$q$) t(x int);
  perform dblink_send_query('down', $q$select public.casino_craps_down('11111111-1111-1111-1111-111111111111', 'place', 8)::text$q$);
  perform pg_sleep(0.4);
  perform * from dblink('roll', $q$select 1 from public.casino_rounds where user_id = '11111111-1111-1111-1111-111111111111' and status = 'open' for update$q$) t(x int);
  perform dblink_exec('roll', 'commit');
  select x into r from dblink_get_result('down') t(x text);
  perform pg_temp.check(r::jsonb->>'riding' = '10', 'the take-down went through after the roll: ' || r);
end $$;
