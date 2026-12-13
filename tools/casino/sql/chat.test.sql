-- Table chat (20261213070000_casino_table_chat.sql). Run: tools/casino/run.sh chat
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.errx(stmt text) returns text language plpgsql as $$
begin execute stmt; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.errx(text) to anon, authenticated;
create temp table tid (k text primary key, id bigint);
grant select on tid to authenticated, anon;
create or replace function pg_temp.t(k text) returns bigint language sql as $$ select id from tid where tid.k = $1 $$;
grant execute on function pg_temp.t(text) to authenticated, anon;

-- A = Loser (1111), B = Loser 2 (4444) share a blackjack table. C = Loser 7 is a
-- member at a different (solo) table. N (3333) has no team.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select public.casino_sit('blackjack', false);
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select public.casino_sit('blackjack', false);
select casino_test.as_user('a0000000-0000-0000-0000-000000000007'); select public.casino_enter();
select public.casino_sit('blackjack', true);
reset role;
insert into tid select 'shared', table_id from public.casino_seats where user_id = '11111111-1111-1111-1111-111111111111' and left_at is null;
insert into tid select 'solo', table_id from public.casino_seats where user_id = 'a0000000-0000-0000-0000-000000000007' and left_at is null;
select pg_temp.check((select count(distinct table_id) = 1 and count(*) = 2 from public.casino_seats
                       where user_id in ('11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444')
                         and left_at is null and table_id = pg_temp.t('shared')), 'A and B share one table');
-- backdate the seats so "since you sat down" includes everything below
update public.casino_seats set joined_at = now() - interval '1 hour' where left_at is null;

set role authenticated;
-- A talks; B sees it in realtime pulls; the author is A, name from the server
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_chat_send(pg_temp.t('shared'), '  Nice   hand ') @> '{"body": "Nice hand", "name": "Loser", "me": true}',
                     'A sends; whitespace squeezed, name is A''s');
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(public.casino_chat(pg_temp.t('shared')) @> '[{"name": "Loser", "body": "Nice hand", "me": false, "picky": false}]',
                     'B reads A''s message');
select pg_temp.check((select count(*) from public.casino_table_chat) = 1, 'B reads the row through RLS');
select pg_temp.check(public.casino_chat(pg_temp.t('shared'), (select max(id) from public.casino_table_chat)) = '[]', 'p_after skips what B has');

-- C (a member, seated elsewhere) and N (no team) and anon can't read or write
select casino_test.as_user('a0000000-0000-0000-0000-000000000007');
select pg_temp.check(pg_temp.err(format('public.casino_chat(%s)', pg_temp.t('shared'))) = 'casino: not at that table', 'C cannot read');
select pg_temp.check(pg_temp.err(format('public.casino_chat_send(%s, %L)', pg_temp.t('shared'), 'hi')) = 'casino: not at that table', 'C cannot write');
select pg_temp.check((select count(*) from public.casino_table_chat) = 0, 'RLS hides the rows from C');
select pg_temp.check(pg_temp.err(format('public.casino_chat_send(%s, %L)', pg_temp.t('solo'), 'hi')) = 'casino: not at that table', 'no chat at a solo table');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check(pg_temp.err(format('public.casino_chat_send(%s, %L)', pg_temp.t('shared'), 'hi')) = 'casino: not at that table', 'N cannot write');
select pg_temp.check((select count(*) from public.casino_table_chat) = 0, 'RLS hides the rows from N');
-- nobody writes the table directly, not even a seated player, and nobody sees user_id
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.errx(format('insert into public.casino_table_chat (table_id, user_id, name, body) values (%s, %L, %L, %L)',
                       pg_temp.t('shared'), '44444444-4444-4444-4444-444444444444', 'Loser 2', 'forged')) like 'permission denied%', 'no direct insert (no forging B)');
select pg_temp.check(pg_temp.errx('update public.casino_table_chat set body = ''x''') like 'permission denied%', 'no update');
select pg_temp.check(pg_temp.errx('delete from public.casino_table_chat') like 'permission denied%', 'no delete');
select pg_temp.check(pg_temp.err('user_id from public.casino_table_chat') like 'permission denied%', 'user_id is not readable');
reset role;
set role anon;
select casino_test.as_user(null);
select pg_temp.check(pg_temp.err(format('public.casino_chat(%s)', pg_temp.t('shared'))) like 'permission denied%', 'anon cannot read');
select pg_temp.check(pg_temp.err('id from public.casino_table_chat') like 'permission denied%', 'anon cannot select');
reset role;

-- Rate limit: A just spoke (1 per 2 s)
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.err(format('public.casino_chat_send(%s, %L)', pg_temp.t('shared'), 'again')) = 'casino: slow down', '2-second limit');
-- B is not slowed by A
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_chat_send(pg_temp.t('shared'), '🔥');
reset role;
update public.casino_table_chat set created_at = created_at - interval '3 seconds';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_chat_send(pg_temp.t('shared'), 'GG') ->> 'body' = 'GG', 'after 2 s A can talk again');
-- empty and too long
reset role;
update public.casino_table_chat set created_at = created_at - interval '3 seconds';
set role authenticated;
select pg_temp.check(pg_temp.err(format('public.casino_chat_send(%s, %L)', pg_temp.t('shared'), E'  \n ')) = 'casino: say something', 'blank refused');
select pg_temp.check(pg_temp.err(format('public.casino_chat_send(%s, %L)', pg_temp.t('shared'), repeat('x', 141))) = 'casino: 140 characters max', '141 chars refused');
select pg_temp.check(char_length(public.casino_chat_send(pg_temp.t('shared'), repeat('y', 140)) ->> 'body') = 140, '140 chars fine');
reset role;
-- 20 a minute: A has 2 recent; add 18 more spread over the last minute (none in the last 2 s)
insert into public.casino_table_chat (table_id, user_id, name, body, created_at)
  select pg_temp.t('shared'), '11111111-1111-1111-1111-111111111111', 'Loser', 'spam ' || n, now() - make_interval(secs => 3 + n)
    from generate_series(1, 18) n;
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.err(format('public.casino_chat_send(%s, %L)', pg_temp.t('shared'), 'one more')) = 'casino: slow down', '20 a minute');
reset role;
update public.casino_table_chat set created_at = created_at - interval '61 seconds';
set role authenticated;
select pg_temp.check(public.casino_chat_send(pg_temp.t('shared'), 'back') ->> 'body' = 'back', 'a minute later A can talk');
reset role;

-- History: the view gives the last 50; old rows past 50 get pruned on send
insert into public.casino_table_chat (table_id, user_id, name, body, created_at)
  select pg_temp.t('shared'), '44444444-4444-4444-4444-444444444444', 'Loser 2', 'old ' || n, now() - interval '10 minutes'
    from generate_series(1, 80) n;
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(jsonb_array_length(public.casino_chat(pg_temp.t('shared'))) = 50, 'view caps at 50');
select pg_temp.check(public.casino_chat(pg_temp.t('shared')) -> -1 ->> 'body' = 'old 80'
                     and public.casino_chat(pg_temp.t('shared')) -> 0 ->> 'body' = 'old 31', 'the newest 50, oldest first');
reset role;
update public.casino_table_chat set created_at = created_at - interval '3 seconds' where user_id = '44444444-4444-4444-4444-444444444444' and body = '🔥';
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_chat_send(pg_temp.t('shared'), 'Dealer''s hot');
reset role;
select pg_temp.check((select count(*) from public.casino_table_chat where body like 'old %') = 49
                     and (select count(*) from public.casino_table_chat where body = 'back') = 1,
                     'pruned to the last 50 (rows under 2 minutes old kept for the rate limit)');

-- Current session: a player who leaves and sits back down sees only what's new
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_leave('blackjack');
select pg_temp.check(pg_temp.err(format('public.casino_chat(%s)', pg_temp.t('shared'))) = 'casino: not at that table', 'left: no more reading');
select public.casino_sit('blackjack', false, pg_temp.t('shared'));
select pg_temp.check(public.casino_chat(pg_temp.t('shared')) = '[]', 'back at the table: a fresh session');
reset role;

-- Picky on a big win: forced odds, 5-minute cooldown, never on a solo table
create or replace function public.casino_chat_picky_odds() returns numeric language sql immutable as $$ select 1.0 $$;
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'blackjack', 25000, '{}'::jsonb);
select pg_temp.check((select count(*) from public.casino_table_chat where user_id is null and table_id = pg_temp.t('shared')
                        and name = 'Picky' and (body like '%Loser%')) = 1, 'Picky drops a line naming the winner');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'blackjack', 25000, '{}'::jsonb);
select pg_temp.check((select count(*) from public.casino_table_chat where user_id is null) = 1, 'Picky cooldown');
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'blackjack', 500, '{}'::jsonb);
select public.casino_apply('a0000000-0000-0000-0000-000000000007', 'blackjack', 25000, '{}'::jsonb);
select pg_temp.check((select count(*) from public.casino_table_chat where user_id is null) = 1, 'no Picky on small wins or solo tables');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(public.casino_chat(pg_temp.t('shared')) @> '[{"name": "Picky", "picky": true, "me": false}]', 'B sees Picky''s line');
reset role;
create or replace function public.casino_chat_picky_odds() returns numeric language sql immutable as $$ select 0 $$;
update public.casino_table_chat set created_at = created_at - interval '10 minutes' where user_id is null;
select public.casino_apply('11111111-1111-1111-1111-111111111111', 'blackjack', 25000, '{}'::jsonb);
select pg_temp.check((select count(*) from public.casino_table_chat where user_id is null) = 1, 'odds 0 = off');
-- every line fills in
select pg_temp.check(bool_and(public.casino_chat_picky_line('Bob', 1234567, k / 6.0 + 0.01) ~ '^[^{}]*Bob[^{}]*$'), 'all six lines name the winner')
  from generate_series(0, 5) k;
select pg_temp.check(public.casino_chat_picky_line('Bob', 1234567, 0) like '%1,234,567%', 'amount formatted');
