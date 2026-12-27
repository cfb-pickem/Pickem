-- Tax the Rich (20261231020000). Run: tools/casino/run.sh tax
--   1. off = nothing; 2. nobody pays before the pop-up has been up for a day; 3. the lines, to the chip; 4. once a day, reruns, a missed day, two copies at once;
--   5. never the last 100,000, never a bet, a hand holds it up that day only; 6. falling out and coming back; 7. the 100 million club's rate;
--   8. shown to somebody under the line; 9. the note, the house's books, the margin call, authority; 10. the hour, winter and summer; 11. started by hand (20261231050000)
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.worth(u uuid, n bigint) returns void language sql as $$ update public.casino_wallets set balance = n where user_id = u $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.at(d text) returns timestamptz language sql as $$ select d::timestamp at time zone 'America/Chicago' $$;
create or replace function pg_temp.seen(u uuid, t text, d text) returns void language sql as $$
  insert into public.casino_tax_notices (user_id, tier, seen_at) values (u, t, pg_temp.at(d)) on conflict (user_id, tier) do update set seen_at = excluded.seen_at, lapsed = false $$;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; v jsonb; n int; h0 jsonb; tid bigint; rid bigint; d date; five timestamptz;
begin
  -- 1
  perform pg_temp.worth(A, 15000000); perform pg_temp.worth(B, 9999999); perform pg_temp.seen(A, 'tenm', '2027-01-01 08:00');
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-04 05:00')) = 'off' and pg_temp.bal(A) = 15000000 and casino_tax_view(A) is null, 'off');
  perform casino_test.as_user(A);
  perform pg_temp.check(casino_prizes() = '{"tower": false, "prizes": false}', 'off: nothing for the page');
  update casino_tier_cfg set enabled = true where part = 'tax'; delete from casino_tax_notices;
  -- 2
  v := casino_prizes()->'tax';
  perform pg_temp.check(v->'notice'->>'kind' = 'join' and v->'notice'->>'tier' = 'tenm' and (v->'notice'->>'rate')::int = 500000 and (v->'notice'->>'first')::timestamptz >= now() + interval '1 day'
    and (v->'notice'->>'first')::timestamptz <= now() + interval '2 days 1 hour', 'the pop-up, and its first bill is a day off: ' || v::text);
  perform casino_tax_run(pg_temp.at('2027-01-04 05:00')); perform pg_temp.check(pg_temp.bal(A) = 15000000, 'never seen it: never billed');
  perform casino_tax_seen('tenm'); perform pg_temp.check(casino_prizes()->'tax'->'notice' is null, 'seen once');
  perform pg_temp.check(casino_tax_first(pg_temp.at('2027-01-04 04:59')) = pg_temp.at('2027-01-05 05:00') and casino_tax_first(pg_temp.at('2027-01-04 05:01')) = pg_temp.at('2027-01-06 05:00'), 'first bill: the first 5 AM a day later');
  perform pg_temp.seen(A, 'tenm', '2027-01-05 05:01');
  perform casino_tax_run(pg_temp.at('2027-01-06 05:00')); perform pg_temp.check(pg_temp.bal(A) = 15000000, 'one minute short of a day');
  perform casino_tax_seen('tenm'); perform pg_temp.check((select seen_at = pg_temp.at('2027-01-05 05:01') from casino_tax_notices where user_id = A), 'saying it again doesn''t move the first bill');
  -- 3, 4
  perform pg_temp.seen(A, 'tenm', '2027-01-05 08:00'); perform pg_temp.seen(B, 'tenm', '2027-01-05 08:00');
  perform pg_temp.worth(A, 10000000);
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-07 04:59')) = 'early', 'before 5');
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-07 05:00')) = '1 paid, 0 later', 'one bill');
  perform pg_temp.check(pg_temp.bal(A) = 9500000 and pg_temp.bal(B) = 9999999, 'exactly 10,000,000 pays 500,000; 9,999,999 pays nothing');
  perform pg_temp.check((select game = 'tax' and delta = -500000 and note->>'what' like 'Tax the Rich%' from casino_ledger where user_id = A order by id desc limit 1), 'its own line in the ledger');
  perform pg_temp.worth(A, 30000000); perform pg_temp.worth(B, 12000000);
  perform casino_tax_run(pg_temp.at('2027-01-07 05:00')); perform casino_tax_run(pg_temp.at('2027-01-07 23:59'));
  perform pg_temp.check(pg_temp.bal(A) = 30000000 and pg_temp.bal(B) = 12000000, 'reruns: nobody twice, and nobody who got rich after 5');
  delete from casino_tax_notices where user_id = B;
  perform casino_tax_run(pg_temp.at('2027-01-11 17:00')); perform pg_temp.check(pg_temp.bal(A) = 29500000, 'three days down, late on the fourth: one day''s bill');
  perform casino_tax_run(pg_temp.at('2027-01-12 05:00')); perform pg_temp.check(pg_temp.bal(A) = 29000000, 'the next day');
  -- 9: the note adds them up and goes away
  v := casino_prizes()->'tax'->'bill';
  perform pg_temp.check((v->>'amount')::int = 1500000 and (v->>'days')::int = 3, 'the note: ' || v::text);
  perform casino_tax_seen('bill'); perform pg_temp.check(casino_prizes()->'tax'->'bill' is null, 'told once');
  -- 5
  insert into casino_sports_tickets (user_id, key, stake, pays, status) values (A, gen_random_uuid(), 11000000, 22000000, 'open');
  perform pg_temp.worth(A, 250000); perform casino_tax_run(pg_temp.at('2027-01-13 05:00'));
  perform pg_temp.check(pg_temp.bal(A) = 100000 and (select stake = 11000000 from casino_sports_tickets where user_id = A), 'worth counts the bets, the bill only the wallet, and 100,000 stays');
  perform casino_tax_run(pg_temp.at('2027-01-14 05:00')); perform pg_temp.check(pg_temp.bal(A) = 100000 and (select state = 'void' from casino_tax where user_id = A and day = '2027-01-14'), 'nothing left to take');
  delete from casino_sports_tickets where user_id = A; perform pg_temp.worth(A, 20000000);
  insert into casino_rounds (user_id, game, status, bet, updated_at) values (A, 'poker', 'open', 500000, pg_temp.at('2027-01-15 04:58')) returning id into rid;
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-15 05:00')) = '0 paid, 1 later' and pg_temp.bal(A) = 20000000, 'mid-hand: not now');
  update casino_rounds set status = 'done' where id = rid;
  perform casino_tax_run(pg_temp.at('2027-01-15 06:00')); perform pg_temp.check(pg_temp.bal(A) = 19500000, 'the hand is over: now');
  update casino_rounds set status = 'open', updated_at = pg_temp.at('2027-01-16 04:58') where id = rid;
  perform casino_tax_run(pg_temp.at('2027-01-16 05:00')); update casino_rounds set status = 'done' where id = rid;
  perform casino_tax_run(pg_temp.at('2027-01-17 05:00')); perform pg_temp.check(pg_temp.bal(A) = 19000000, 'yesterday''s held-up bill is forgiven');
  update casino_rounds set status = 'open', updated_at = pg_temp.at('2027-01-18 01:00') where id = rid;
  perform casino_tax_run(pg_temp.at('2027-01-18 05:00')); perform pg_temp.check(pg_temp.bal(A) = 18500000, 'a hand left open for hours isn''t a way out');
  update casino_rounds set status = 'open', updated_at = pg_temp.at('2027-01-19 04:58') where id = rid; perform casino_tax_run(pg_temp.at('2027-01-19 05:00'));
  update casino_rounds set status = 'done' where id = rid; perform pg_temp.worth(A, 9000000);
  perform casino_tax_run(pg_temp.at('2027-01-19 07:00')); perform pg_temp.check(pg_temp.bal(A) = 9000000, 'lost it in that hand: nothing to pay');
  -- 6
  perform casino_tax_run(pg_temp.at('2027-01-20 05:00')); perform pg_temp.worth(A, 10500000);
  v := casino_prizes()->'tax'->'notice'; perform pg_temp.check(v->>'kind' = 'join' and (v->>'back')::boolean, 'back in the club: the pop-up again');
  perform casino_tax_run(pg_temp.at('2027-01-21 05:00')); perform pg_temp.check(pg_temp.bal(A) = 10500000, 'and no bill until it''s seen');
  -- 7
  perform pg_temp.worth(A, 100000000); perform pg_temp.seen(A, 'tenm', '2027-01-21 08:00');
  update casino_extras_cfg set enabled = false where part = 'club100';
  perform casino_tax_run(pg_temp.at('2027-01-23 05:00')); perform pg_temp.check(pg_temp.bal(A) = 99500000, '100 million, that club closed: the small rate');
  update casino_extras_cfg set enabled = true where part = 'club100'; perform pg_temp.worth(A, 100000000);
  v := casino_prizes()->'tax'->'notice'; perform pg_temp.check(v->>'tier' = 'club100' and (v->>'rate')::int = 1000000, 'the big club''s own pop-up');
  perform casino_tax_run(pg_temp.at('2027-01-24 05:00')); perform pg_temp.check(pg_temp.bal(A) = 99500000, 'not told about the big rate yet: the small one');
  perform pg_temp.worth(A, 100000000); perform pg_temp.seen(A, 'club100', '2027-01-24 08:00');
  perform casino_tax_run(pg_temp.at('2027-01-26 05:00')); perform pg_temp.check(pg_temp.bal(A) = 99000000, '1,000,000, not both');
  perform casino_tax_run(pg_temp.at('2027-01-27 05:00')); perform pg_temp.check(pg_temp.bal(A) = 98500000, '99,000,000 is the small rate again');
  -- 8
  delete from casino_tax_notices; perform pg_temp.worth(B, 9600000); insert into casino_tax_notices (user_id, tier, show_once) values (B, 'tenm', true);
  perform casino_test.as_user(B);
  v := casino_prizes()->'tax'->'notice'; perform pg_temp.check(v->>'kind' = 'under' and v->'first' is null, 'under the line, shown once: ' || v::text);
  perform casino_tax_run(pg_temp.at('2027-01-28 05:00')); perform casino_tax_seen('under');
  perform pg_temp.check(casino_prizes()->'tax'->'notice' is null and pg_temp.bal(B) = 9600000, 'seen, and nothing taken');
  perform pg_temp.worth(B, 10000001); perform pg_temp.check(casino_prizes()->'tax'->'notice'->>'kind' = 'join', 'in the club: the real one');
  delete from casino_tax_notices; insert into casino_tax_notices (user_id, tier, show_once) values (B, 'tenm', true);
  v := casino_prizes()->'tax'->'notice'; perform pg_temp.check(v->>'kind' = 'join' and not (v->>'back')::boolean, 'over the line: the real one from the start');
  perform casino_tax_seen('tenm'); perform pg_temp.check(casino_prizes()->'tax'->'notice' is null, 'and only once');
  perform pg_temp.worth(B, 50); delete from casino_tax_notices; perform casino_tax_seen('tenm'); perform pg_temp.check(not exists (select 1 from casino_tax_notices), 'under the line can''t sign up early');
  -- 9
  h0 := casino_house(); perform pg_temp.worth(A, 20000000); perform casino_apply(A, 'tax', -500000, null);
  perform pg_temp.check(casino_house() = h0, 'not the house''s winnings');
  perform pg_temp.check(casino_taxed_out(A), 'and the margin call knows a tax when it sees one');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_tax_run(timestamptz)', 'execute') and not has_function_privilege('authenticated', 'public.casino_tax_take(uuid, date, timestamptz)', 'execute')
    and not has_function_privilege('authenticated', 'public.casino_tax_view(uuid)', 'execute') and has_function_privilege('authenticated', 'public.casino_tax_seen(text)', 'execute')
    and not has_function_privilege('anon', 'public.casino_tax_seen(text)', 'execute') and not has_table_privilege('authenticated', 'public.casino_tax', 'select'), 'who may call what');
  -- 10
  delete from casino_tax_notices; delete from casino_tax_days; delete from casino_tax; perform pg_temp.seen(A, 'tenm', '2027-03-01 08:00');
  perform pg_temp.check(casino_tax_run('2027-03-13 10:59+00') = 'early' and casino_tax_run('2027-03-13 11:00+00') = '1 paid, 0 later', 'winter: 5 AM is 11 UTC');
  perform pg_temp.check(casino_tax_run('2027-03-14 09:59+00') = 'early' and casino_tax_run('2027-03-14 10:00+00') = '1 paid, 0 later', 'summer: 10 UTC');
  -- 11: 5 AM has run and billed nobody, nobody has seen the pop-up; then "start today"
  delete from casino_tax_notices; delete from casino_tax_days; delete from casino_tax; d := casino_chicago_day(); five := (d + time '05:00') at time zone 'America/Chicago';
  perform pg_temp.worth(A, 15233327); perform pg_temp.worth(B, 10049655);
  insert into casino_tax_notices (user_id, tier, show_once) values (A, 'tenm', true), (B, 'tenm', true);
  perform pg_temp.check(casino_tax_run(five) = '0 paid, 0 later', 'the normal run bills nobody');
  perform pg_temp.check(casino_tax_start(five + interval '3 hours') = '2 paid, 0 later' and pg_temp.bal(A) = 14733327 and pg_temp.bal(B) = 9549655, 'started: today''s bill, both');
  perform casino_tax_start(five + interval '4 hours'); perform casino_tax_run(five + interval '5 hours');
  perform pg_temp.check(pg_temp.bal(A) = 14733327 and pg_temp.bal(B) = 9549655 and (select count(*) = 2 and bool_and(state = 'paid' and amount = 500000) from casino_tax where day = d), 'asked again: once a day');
  perform casino_test.as_user(A); v := casino_prizes()->'tax';
  perform pg_temp.check(v->'notice'->>'kind' = 'join' and (v->'notice'->>'first')::timestamptz between now() and now() + interval '25 hours' and (v->'bill'->>'amount')::int = 500000, 'still gets the pop-up, with the next 5 AM on it: ' || v::text);
  perform casino_tax_seen('tenm'); perform pg_temp.check(casino_prizes()->'tax'->'notice' is null, 'once');
  perform casino_test.as_user(B); perform pg_temp.check(casino_prizes()->'tax'->'notice'->>'kind' = 'under', 'taxed out of the club: the other paper');
  perform pg_temp.check(casino_tax_run(five + interval '1 day') = '1 paid, 0 later' and pg_temp.bal(A) = 14233327 and pg_temp.bal(B) = 9549655, 'tomorrow, 5 AM: as always, and nobody under the line');
  perform pg_temp.worth(B, 12000000); perform pg_temp.check(casino_prizes()->'tax'->'notice'->>'kind' = 'join' and casino_tax_rate(B, five + interval '2 days') = 0, 'back in the club: the free day again');
  perform casino_tax_seen('tenm'); perform pg_temp.check(casino_tax_rate(B, now()) = 0 and casino_tax_rate(B, now() + interval '1 day') = 500000, 'which is a day');
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_tax_start(timestamptz)', 'execute') and not has_function_privilege('anon', 'public.casino_tax_start(timestamptz)', 'execute'), 'not a button');
end $$;
-- two copies of the job in the same second, from two connections: one bill
update public.casino_wallets set balance = 50000000 where user_id = '11111111-1111-1111-1111-111111111111';
delete from public.casino_tax; delete from public.casino_tax_days;
do $$
declare c text := 'dbname=' || current_database() || ' host=' || split_part(current_setting('unix_socket_directories'), ',', 1) || ' port=' || current_setting('port') || ' user=postgres'; i int; r text;
begin
  for i in 1 .. 6 loop perform dblink_connect('c' || i, c); end loop;
  for i in 1 .. 6 loop perform dblink_send_query('c' || i, 'select public.casino_tax_run(''2027-04-01 12:00+00'')'); end loop;
  for i in 1 .. 6 loop select x into r from dblink_get_result('c' || i) as t(x text); perform dblink_disconnect('c' || i); end loop;
end $$;
select pg_temp.check((select balance = 49500000 from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111'), 'six copies at once: one bill');
