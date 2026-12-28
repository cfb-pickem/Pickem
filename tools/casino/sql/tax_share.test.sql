-- Tax the Rich, shared out (20261231210000). Run: tools/casino/run.sh tax_share
--   1. off = as before, and nothing from then is split later; 2. equal shares, to everybody it should go to and nobody else; 3. 10,000,000 to the chip, taxed or not;
--   4. reruns; 5. a late payer; 6. rounding; 7. nobody eligible, nobody taxed; 8. switches; 9. what a share sets off: 0, the Players Club, a margin call, 100,000, 1,000,000,
--   10,000,000, mid-hand, arrest, Evil Picky's; 10. books, feed, records, the note; 11. who may call it; 12. a held wallet: next hour; 13. six copies at once
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$
  select (array['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444', '66666666-6666-6666-6666-666666666666',
    'a0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000009'])[n]::uuid $$;
create or replace function pg_temp.bal(n int) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = pg_temp.u(n) $$;
create or replace function pg_temp.at(d text) returns timestamptz language sql as $$ select d::timestamp at time zone 'America/Chicago' $$;
-- everybody's wallet, in order; the first two have seen the pop-up long ago
create or replace function pg_temp.set(variadic b bigint[]) returns void language sql as $$
  update public.casino_wallets w set balance = b[i] from generate_subscripts(b, 1) i where w.user_id = pg_temp.u(i);
  insert into public.casino_tax_notices (user_id, tier, seen_at) values (pg_temp.u(1), 'tenm', '2026-01-01'), (pg_temp.u(2), 'tenm', '2026-01-01')
    on conflict (user_id, tier) do update set seen_at = excluded.seen_at, lapsed = false $$;
create or replace function pg_temp.all_of() returns bigint language sql as $$ select sum(balance)::bigint from public.casino_wallets $$;
insert into public.casino_wallets (user_id, balance) select pg_temp.u(i), 0 from generate_series(1, 7) i;
-- a wallet with no team, the exhibition team's, and a test player
insert into auth.users (id) values ('b0000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.casino_wallets (user_id, balance) values ('b0000000-0000-0000-0000-000000000001', 500), ('55555555-5555-5555-5555-555555555555', 500), ('a0000000-0000-0000-0000-00000000000a', 500);
update public.teams set team_name = 'zz Test' where user_id = 'a0000000-0000-0000-0000-00000000000a';
update public.casino_tier_cfg set enabled = true where part = 'tax';
do $$
declare v jsonb; n int; t0 bigint; h0 jsonb; rid bigint; r text; five timestamptz;
begin
  -- 1
  perform pg_temp.set(15000000, 5000, 0, 10, 20, 30, 40);
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-04 05:00')) = '1 paid, 0 later' and pg_temp.bal(1) = 14500000 and pg_temp.bal(2) = 5000 and not exists (select 1 from casino_tax_shares), 'off: the tax as it was');
  perform pg_temp.check(casino_tax_view(pg_temp.u(1))->'share' is null, 'off: the page isn''t told it''s shared');
  update casino_tier_cfg set enabled = true where part = 'share';
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-04 09:00')) = '0 paid, 0 later' and pg_temp.bal(2) = 5000, 'switched on: what was taken before isn''t split');
  -- 2
  t0 := pg_temp.all_of();
  r := casino_tax_run(pg_temp.at('2027-01-05 05:00'));
  perform pg_temp.check(r = '1 paid, 0 later; 1 split between 6, 499998 handed out', 'the split: ' || r);
  perform pg_temp.check(pg_temp.bal(1) = 14000000 and pg_temp.bal(2) = 88333 and pg_temp.bal(3) = 83333 and pg_temp.bal(4) = 83343 and pg_temp.bal(7) = 83373, 'an equal share each: playoff, eliminated, commissioner; none for the payer');
  perform pg_temp.check((select bool_and(balance = 500) and count(*) = 3 from casino_wallets where user_id not in (select pg_temp.u(i) from generate_series(1, 7) i)), 'none for a test player, the exhibition team or a wallet without a team');
  perform pg_temp.check(pg_temp.all_of() = t0 - 2, 'never more than was collected: two chips didn''t divide');
  perform pg_temp.check((select count(*) = 6 and bool_and(delta = 83333 and note->>'day' = '2027-01-05') from casino_ledger where game = 'taxshare') and (select bool_and(l.game = 'taxshare' and l.user_id = s.user_id and l.delta = s.amount) from casino_tax_shares s join casino_ledger l on l.id = s.ledger_id), 'each one a row in the ledger');
  -- 4
  perform casino_tax_run(pg_temp.at('2027-01-05 05:00')); perform casino_tax_run(pg_temp.at('2027-01-05 23:00')); perform casino_tax_split();
  perform pg_temp.check(pg_temp.all_of() = t0 - 2 and (select count(*) = 6 from casino_ledger where game = 'taxshare'), 'reruns: once');
  -- 3. two payers: 2 pays and falls under the line, so a share of 1's bill and not of their own; 3 is over the line and was never taxed; 4 is on it to the chip; 5 one under; 6 there with bets
  perform pg_temp.set(20000000, 10200000, 12000000, 10000000, 9999999, 9000000, 0);
  insert into casino_sports_tickets (user_id, key, stake, pays, status) values (pg_temp.u(6), gen_random_uuid(), 1000000, 2000000, 'open');
  r := casino_tax_run(pg_temp.at('2027-01-06 05:00'));
  perform pg_temp.check(pg_temp.bal(1) = 19500000 and pg_temp.bal(3) = 12000000, 'taxed or not, over the line gets nothing: ' || r);
  perform pg_temp.check(pg_temp.bal(4) = 10000000 and pg_temp.bal(6) = 9000000, 'nor at exactly 10,000,000, wallet or wallet and bets');
  perform pg_temp.check(pg_temp.bal(2) = 9700000 + 500000 / 3 and pg_temp.bal(5) = 9999999 + 500000 / 3 + 500000 / 2 and pg_temp.bal(7) = 500000 / 3 + 500000 / 2, 'under it: everybody''s bill but their own, one chip under and over it after the first share or not');
  perform pg_temp.check((select heads from casino_tax where user_id = pg_temp.u(1) and day = '2027-01-06') = 3 and (select heads from casino_tax where user_id = pg_temp.u(2) and day = '2027-01-06') = 2
    and not exists (select 1 from casino_tax_shares where payer = user_id), 'nobody a share of their own');
  delete from casino_sports_tickets where user_id = pg_temp.u(6);
  -- 5
  perform pg_temp.set(20000000, 15000000, 0, 0, 0, 0, 0);
  insert into casino_rounds (user_id, game, status, bet, updated_at) values (pg_temp.u(2), 'poker', 'open', 100, pg_temp.at('2027-01-07 04:58')) returning id into rid;
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-07 05:00')) = '1 paid, 1 later; 1 split between 5, 500000 handed out' and pg_temp.bal(3) = 100000, 'one is mid-hand: the other''s bill goes out now');
  update casino_rounds set status = 'done' where id = rid; perform pg_temp.set(20000000, 15000000, 11000000);
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-07 06:00')) = '1 paid, 0 later; 1 split between 4, 500000 handed out' and pg_temp.bal(4) = 225000 and pg_temp.bal(3) = 11000000 and pg_temp.bal(1) = 20000000, 'the late one: only that bill, and who''s in counts then');
  perform casino_tax_run(pg_temp.at('2027-01-07 07:00')); perform pg_temp.check(pg_temp.bal(4) = 225000, 'and once');
  -- 6
  perform pg_temp.set(9900003 + 100000, 0, 0, 0, 0, 0, 0); perform pg_temp.set(100005, 0, 0, 0, 0, 0, 0);
  insert into casino_sports_tickets (user_id, key, stake, pays, status) values (pg_temp.u(1), gen_random_uuid(), 11000000, 22000000, 'open');
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-08 05:00')) like '1 paid, 0 later; 1 split between 6, 0 handed out' and pg_temp.bal(1) = 100000 and pg_temp.bal(3) = 0, '5 chips between 6: nobody');
  perform pg_temp.set(100013, 0, 0, 0, 0, 0, 0); perform casino_tax_run(pg_temp.at('2027-01-09 05:00'));
  perform pg_temp.check((select sum(amount) = 12 and count(*) = 6 from casino_tax_shares where day = '2027-01-09'), '13 between 6: 2 each');
  delete from casino_sports_tickets where user_id = pg_temp.u(1);
  -- 7
  perform pg_temp.set(20000000, 11000000, 10000000, 10000000, 10000000, 10000000, 10000000);
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-10 05:00')) like '2 paid, 0 later; 2 split between 0, 0 handed out' and pg_temp.bal(1) = 19500000 and pg_temp.bal(2) = 10500000, 'everybody is rich: it leaves the game');
  perform pg_temp.set(5000, 5000, 5000, 5000, 5000, 5000, 5000);
  perform pg_temp.check(casino_tax_run(pg_temp.at('2027-01-11 05:00')) = '0 paid, 0 later' and pg_temp.bal(3) = 5000, 'nobody taxed: nothing');
  -- 8
  perform pg_temp.set(20000000, 5000, 5000, 5000, 5000, 5000, 5000);
  update casino_tier_cfg set enabled = false where part = 'tax'; perform casino_tax_run(pg_temp.at('2027-01-12 05:00'));
  update casino_tax set split_at = null where day = '2027-01-10'; perform casino_tax_split();
  perform pg_temp.check(pg_temp.bal(1) = 20000000 and pg_temp.bal(3) = 5000, 'the tax is off: no bill, and nothing paid even if there''s some left');
  update casino_tax set split_at = now() where day = '2027-01-10'; update casino_tier_cfg set enabled = true where part = 'tax'; update casino_tier_cfg set enabled = false where part = 'share';
  perform casino_tax_run(pg_temp.at('2027-01-13 05:00')); update casino_tier_cfg set enabled = true where part = 'share'; perform casino_tax_run(pg_temp.at('2027-01-13 06:00'));
  perform pg_temp.check(pg_temp.bal(1) = 19500000 and pg_temp.bal(3) = 5000, 'only the split off: the bill as before, and not paid back later');
  -- 9
  delete from casino_vip; delete from casino_runs; set constraints all immediate;
  perform pg_temp.set(20000000, 0, 60000, 950000, 9990000, 5000, 5000);
  insert into casino_vip (user_id, status, club_at) values (pg_temp.u(6), 'none', now()) on conflict (user_id) do update set club_at = now();
  insert into casino_rounds (user_id, game, status, bet, updated_at) values (pg_temp.u(6), 'poker', 'open', 5000, now()) returning id into rid; update casino_wallets set balance = 0 where user_id = pg_temp.u(6);
  update casino_runs set ten = true where user_id = pg_temp.u(2); insert into casino_runs (user_id, ten) values (pg_temp.u(2), true) on conflict do nothing; update casino_extras_cfg set enabled = true where part = 'margin';
  insert into casino_ledger (user_id, game, delta, balance_after) values (pg_temp.u(2), 'blackjack', -100, 0);
  perform pg_temp.check(casino_margin_offer(pg_temp.u(2)) is not null, '(broke, with a margin call waiting)');
  insert into casino_evil_locks (user_id, key, name, hours, locked_at, until) values (pg_temp.u(3), 'k', 'Loser 2', 24, now(), now() + interval '1 day');
  h0 := casino_house(); select count(*) into n from casino_results;
  perform casino_tax_run(pg_temp.at('2027-01-14 05:00')); set constraints all immediate;
  perform pg_temp.check(pg_temp.bal(2) = 83333 and (select broke_grants = 0 from casino_wallets where user_id = pg_temp.u(2)), 'at 0: the share, and it isn''t a refill');
  perform pg_temp.check(casino_margin_offer(pg_temp.u(2)) is null, 'not broke, no margin call');
  update casino_wallets set balance = 0 where user_id = pg_temp.u(2); perform pg_temp.check(casino_margin_offer(pg_temp.u(2)) is not null, 'and it''s there again when they are');
  perform pg_temp.check(pg_temp.bal(6) = 83333 and (select status = 'open' and bet = 5000 from casino_rounds where id = rid) and not exists (select 1 from casino_ledger where user_id = pg_temp.u(6) and game = 'broke'), 'mid-hand and all in: into the wallet, the hand untouched, no reload on top');
  perform pg_temp.check((select status = 'invited' and invite_no = 1 from casino_vip where user_id = pg_temp.u(3)) and casino_evil_locked(pg_temp.u(3)) is not null and pg_temp.bal(3) = 143333, 'over 100,000: the invitation as always, and Evil Picky''s lock stays on');
  perform pg_temp.check(pg_temp.bal(4) = 1033333 and (select count(*) = 1 and bool_and(user_id = pg_temp.u(1)) from casino_lord where active), 'over 1,000,000: the crown is still the richest player''s');
  perform pg_temp.check(pg_temp.bal(5) = 10073333 and casino_tax_view(pg_temp.u(5))->'notice'->>'kind' = 'join' and casino_tax_rate(pg_temp.u(5), pg_temp.at('2027-01-15 05:00')) = 0, 'over 10,000,000: the pop-up and the free day like anybody');
  perform casino_tax_run(pg_temp.at('2027-01-14 06:00')); perform pg_temp.check(pg_temp.bal(5) = 10073333, 'no bill the same morning');
  update casino_rounds set status = 'done' where id = rid;
  -- arrested: the seizure has to stay the last row, or custody ends
  perform pg_temp.set(20000000, 0, 0, 0, 0, 0, 7000); perform casino_arrest_seize('k1', pg_temp.u(7), '{}');
  perform pg_temp.check(casino_in_custody(pg_temp.u(7)), '(in custody)'); perform casino_tax_run(pg_temp.at('2027-01-15 05:00'));
  perform pg_temp.check(pg_temp.bal(7) = 0 and casino_in_custody(pg_temp.u(7)) and pg_temp.bal(3) = 100000, 'arrested: no share, still in custody, the others get it');
  perform casino_arrest_undo('k1'); perform casino_tax_run(pg_temp.at('2027-01-16 05:00')); perform pg_temp.check(pg_temp.bal(7) = 7000 + 83333, 'let go: in again');
  -- 10
  perform pg_temp.check(casino_house() = h0 or (casino_house()->'by_game') ? 'taxshare' = false, 'not in the house''s books');
  h0 := casino_house(); perform pg_temp.set(20000000, 0, 0, 0, 0, 0, 0); perform casino_tax_run(pg_temp.at('2027-01-17 05:00'));
  perform pg_temp.check(casino_house() = h0 and (select count(*) = n from casino_results), 'the house didn''t lose it, and it isn''t a round');
  perform pg_temp.check(not exists (select 1 from casino_ledger where game = 'taxshare' and note ? 'diamond_bonus'), 'no Diamond bonus');
  perform casino_test.as_user(pg_temp.u(3));
  perform pg_temp.check(casino_feed()::text not like '%taxshare%' and (select (p->>'biggest_win')::bigint = 0 from jsonb_array_elements(casino_leaderboard()->'players') p where p->>'is_me' = 'true'), 'not in the feed, not a biggest win');
  update casino_tax_shares set told_at = now() where told_at is null;
  five := (casino_chicago_day() + time '05:00') at time zone 'America/Chicago'; delete from casino_tax where day in (casino_chicago_day(), casino_chicago_day() - 1); delete from casino_tax_days where day in (casino_chicago_day(), casino_chicago_day() - 1);
  perform pg_temp.set(20000000, 11000000, 0, 0, 0, 0, 0); perform casino_tax_run(five - interval '1 day'); update casino_tax_notices set seen_at = null, lapsed = true where user_id = pg_temp.u(2); perform casino_tax_run(five);
  v := casino_prizes()->'tax'; perform pg_temp.check((v->>'share')::boolean and v->'cut' = '{"amount": 300000, "days": 2, "today": true, "pot": 1500000}' and v->'bill' is null, 'the note: ' || v::text);
  perform casino_tax_seen('cut'); perform pg_temp.check(casino_prizes()->'tax'->'cut' is null, 'told once');
  perform pg_temp.check((select count(*) > 0 from casino_tax_shares where user_id = pg_temp.u(4) and told_at is null), 'mine only');
  update casino_tax set told_at = now() where told_at is null and day <> casino_chicago_day(); perform casino_test.as_user(pg_temp.u(1));
  perform pg_temp.check((casino_prizes()->'tax'->'bill'->>'heads')::int = 5 and casino_prizes()->'tax'->'cut' is null, 'the payer hears between how many');
  -- 11
  perform pg_temp.check(not has_function_privilege('authenticated', 'public.casino_tax_split()', 'execute') and not has_function_privilege('anon', 'public.casino_tax_split()', 'execute') and not has_function_privilege('authenticated', 'public.casino_tax_gets(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.casino_tax_run(timestamptz)', 'execute') and not has_function_privilege('authenticated', 'public.casino_tax_take(uuid, date, timestamptz)', 'execute') and has_function_privilege('authenticated', 'public.casino_tax_seen(text)', 'execute')
    and not has_table_privilege('authenticated', 'public.casino_tax_shares', 'select') and not has_table_privilege('anon', 'public.casino_tax_shares', 'select'), 'who may call what');
  perform pg_temp.set(20000000, 0, 0, 0, 0, 0, 0);
end $$;
-- 12, 13: from other connections
create or replace function pg_temp.con() returns text language sql as $$ select 'dbname=' || current_database() || ' host=' || split_part(current_setting('unix_socket_directories'), ',', 1) || ' port=' || current_setting('port') || ' user=postgres' $$;
do $$
declare r text; i int;
begin
  perform dblink_connect('h', pg_temp.con()); perform dblink_connect('t', pg_temp.con());
  perform dblink_exec('h', 'begin'); perform dblink_exec('h', format('update public.casino_wallets set balance = balance where user_id = %L', pg_temp.u(3)));
  select x into r from dblink('t', 'select public.casino_tax_run(''2027-04-01 12:00+00'')') t(x text);
  perform pg_temp.check(r = '1 paid, 0 later; split later', 'somebody holds a wallet: the bill stands, the split waits, all of it: ' || r);
  perform pg_temp.check((select x = 0 from dblink('t', format('select balance from public.casino_wallets where user_id = %L', pg_temp.u(4))) t(x bigint)), 'nobody got half');
  perform dblink_exec('h', 'commit');
  select x into r from dblink('t', 'select public.casino_tax_run(''2027-04-01 13:00+00'')') t(x text);
  perform pg_temp.check(r = '0 paid, 0 later; 1 split between 6, 499998 handed out', 'an hour later: ' || r);
  perform dblink_disconnect('h'); perform dblink_disconnect('t');
end $$;
do $$
declare i int; r text;
begin
  for i in 1 .. 6 loop perform dblink_connect('c' || i, pg_temp.con()); end loop;
  for i in 1 .. 6 loop perform dblink_send_query('c' || i, 'select public.casino_tax_run(''2027-04-02 12:00+00'')'); end loop;
  for i in 1 .. 6 loop select x into r from dblink_get_result('c' || i) as t(x text); perform dblink_disconnect('c' || i); end loop;
end $$;
select pg_temp.check((select count(*) = 6 and count(distinct user_id) = 6 and bool_and(delta = 83333) from public.casino_ledger where game = 'taxshare' and note->>'day' = '2027-04-02') and pg_temp.bal(1) = 19000000, 'six copies at once: one bill, one split');
