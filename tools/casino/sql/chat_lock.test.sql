-- A chat line sent while the sender's own table refreshes (20261224010000): no deadlock. Real parallel
-- sessions (dblink): the refresh holds the table, the line goes out, then the refresh reaches the seat.
-- Run: tools/casino/run.sh chat_lock
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function casino_test.refresh_held(p_table bigint, p_hold float8) returns text language plpgsql as $$
begin
  perform 1 from public.casino_tables where id = p_table for update;
  perform pg_sleep(p_hold);
  update public.casino_seats set last_seen = now() where table_id = p_table and left_at is null;
  return 'ok';
end $$;
create or replace function casino_test.say(p_uid uuid, p_table bigint, p_body text) returns text language plpgsql as $$
begin perform casino_test.as_user(p_uid); return public.casino_chat_send(p_table, p_body)->>'body'; end $$;

\set me '''11111111-1111-1111-1111-111111111111'''
select casino_test.as_user(:me), public.casino_enter();
do $$
declare u uuid := '11111111-1111-1111-1111-111111111111'; g text; tid bigint; ra text; rb text; pa int;
  conn text := format('host=%s port=%s dbname=%s user=postgres',
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database());
begin
  perform dblink_connect('ca', conn); perform dblink_connect('cb', conn);
  select pid into pa from dblink('ca', 'select pg_backend_pid()') as t(pid int);
  foreach g in array array['blackjack', 'race'] loop
    -- seated from a session of its own, so both others see it
    perform * from dblink('ca', format('select casino_test.as_user(%L)::text, public.casino_sit(%L)::text', u, g)) as t(a text, b text);
    tid := (public.casino_my_seat(u, g)).table_id;
    perform pg_temp.check(tid is not null, g || ': seated');
    perform dblink_send_query('ca', format('select casino_test.refresh_held(%s, 0.5)', tid));
    for i in 1..400 loop
      exit when dblink_is_busy('ca') = 0 or exists (select 1 from pg_stat_activity where pid = pa and wait_event = 'PgSleep');
      perform pg_sleep(0.025); perform pg_stat_clear_snapshot();
    end loop;
    perform dblink_send_query('cb', format('select casino_test.say(%L, %s, %L)', u, tid, 'hello ' || g));
    select x into ra from dblink_get_result('ca') as t(x text); perform * from dblink_get_result('ca') as t(x text);
    select x into rb from dblink_get_result('cb') as t(x text); perform * from dblink_get_result('cb') as t(x text);
    perform pg_temp.check(ra = 'ok' and rb = 'hello ' || g, g || ': both went through');
    perform pg_sleep(2.1);   -- one line every 2 seconds
  end loop;
  perform dblink_disconnect('ca'); perform dblink_disconnect('cb');
end $$;
select 'chat_lock: all passed';
