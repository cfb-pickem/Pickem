-- Bonus bets (20261231220000): what a share of the tax is paid in. Run: tools/casino/run.sh bonus
--   1. when it runs out; 2. pays exactly what the game pays, stake included, to the wallet; a loss takes the stake; 3. one spot, never near-certain, no way around it;
--   4. pieces: never more down than there was; 5. bad bets change nothing; 6. alone it's worth nothing, winnings count like any; 7. the reload; 8. switches, running out, a new one;
--   9. arrest; 10. books and feed; 11. who may call what; 12. six at once
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.a() returns uuid language sql immutable as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
create or replace function pg_temp.b() returns uuid language sql immutable as $$ select '22222222-2222-2222-2222-222222222222'::uuid $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.rem(u uuid) returns bigint language sql as $$ select remaining from public.casino_bonus where user_id = u $$;
create or replace function pg_temp.give(u uuid, n bigint, bal bigint default 0) returns void language sql as $$
  insert into public.casino_bonus (user_id, granted, remaining, expires_at) values (u, n, n, now() + interval '5 hours') on conflict (user_id) do update set granted = n, remaining = n, expires_at = excluded.expires_at;
  update public.casino_wallets set balance = bal where user_id = u $$;
-- refused, with nothing moved
create or replace function pg_temp.no(q text, like_ text, what text) returns void language plpgsql as $$
declare b0 bigint := pg_temp.bal(pg_temp.a()); r0 bigint := pg_temp.rem(pg_temp.a()); n0 bigint := (select count(*) from public.casino_bonus_bets); msg text;
begin
  begin execute q; exception when others then msg := sqlerrm; end;
  perform pg_temp.check(msg like like_, what || ': ' || coalesce(msg, 'it went in'));
  perform pg_temp.check(pg_temp.bal(pg_temp.a()) = b0 and pg_temp.rem(pg_temp.a()) = r0 and (select count(*) from public.casino_bonus_bets) = n0, what || ': nothing moved');
end $$;
insert into public.casino_wallets (user_id, balance) values (pg_temp.a(), 0), (pg_temp.b(), 0);
update public.casino_tier_cfg set enabled = true where part in ('bonus', 'share', 'tax');
do $$
declare v jsonb; r jsonb; x record; i int; j int; st int[]; w jsonb; h0 jsonb; n int; sum0 bigint; t text; cov int[]; sp jsonb; most int := 0;
begin
  -- 1
  for x in select * from (values ('2026-12-29 05:00', '2026-12-30 05:00'), ('2026-12-29 05:00:07', '2026-12-30 05:00'), ('2026-12-29 14:00', '2026-12-30 05:00'), ('2026-12-29 23:59', '2026-12-30 05:00'),
      ('2026-12-30 00:30', '2026-12-30 05:00'), ('2026-12-30 01:00', '2026-12-31 05:00'), ('2026-12-30 04:59', '2026-12-31 05:00'), ('2027-03-13 05:00', '2027-03-14 05:00'), ('2027-11-06 05:00', '2027-11-07 05:00')) z(a, b) loop
    perform pg_temp.check(casino_bonus_until(x.a::timestamp at time zone 'America/Chicago') = x.b::timestamp at time zone 'America/Chicago', 'handed out ' || x.a || ', gone ' || x.b);
  end loop;
  perform pg_temp.check((select min(casino_bonus_until(g) - g) >= interval '4 hours' from generate_series('2027-03-10'::timestamptz, '2027-03-17', interval '7 minutes') g), 'never only minutes');
  -- 2. the same stops and the same pocket as a bet with chips
  for i in 1 .. 300 loop
    st := array[casino_rand_int(23), casino_rand_int(23), casino_rand_int(23)]; perform pg_temp.give(pg_temp.a(), 1000, 5000);
    r := casino_bonus_play(pg_temp.a(), 'slots', 100, null, st);
    perform pg_temp.check(pg_temp.rem(pg_temp.a()) = 900 and pg_temp.bal(pg_temp.a()) = 5000 + (r->>'payout')::bigint and (r->>'balance')::bigint = pg_temp.bal(pg_temp.a()) and (r->'bonus'->>'left')::int = 900, 'slots: the stake from the bonus, the pay to the wallet');
    v := casino_slots_resolve(pg_temp.b(), 100, st) from (select pg_temp.give(pg_temp.b(), 1, 5000)) z;
    perform pg_temp.check(r->'payout' = v->'payout' and r->'line' = v->'line' and coalesce(r->'win', 'null') = coalesce(v->'win', 'null'), 'slots: what the machine always pays, no more: ' || (r->>'payout'));
    perform pg_temp.check((r->>'payout')::int = 0 or (r->>'payout')::int > 100, 'slots: a win is more than the bet, or it''s a loss');
  end loop;
  for t, sp in select * from (values ('european', '{"kind":"red"}'::jsonb), ('american', '{"kind":"black"}'), ('european', '{"kind":"odd"}'), ('american', '{"kind":"low"}'), ('european', '{"kind":"dozen","n":2}'), ('american', '{"kind":"column","n":3}'),
      ('european', '{"kind":"straight","nums":[17]}'), ('american', '{"kind":"straight","nums":[37]}'), ('european', '{"kind":"split","nums":[17,18]}'), ('european', '{"kind":"street","nums":[1,2,3]}'), ('american', '{"kind":"trio","nums":[0,2,37]}'),
      ('european', '{"kind":"corner","nums":[1,2,4,5]}'), ('european', '{"kind":"first_four"}'), ('american', '{"kind":"basket"}'), ('european', '{"kind":"sixline","nums":[1,2,3,4,5,6]}')) z(a, b) loop
    n := 0;
    for i in 0 .. case t when 'european' then 36 else 37 end loop
      perform pg_temp.give(pg_temp.a(), 1000, 5000); perform pg_temp.give(pg_temp.b(), 1, 5000);
      r := casino_bonus_play(pg_temp.a(), 'roulette', 100, sp || jsonb_build_object('wheel', t), array[i]); v := casino_roulette_resolve(pg_temp.b(), t, jsonb_build_array(sp || '{"amount":100}'), i);
      perform pg_temp.check(r->'payout' = v->'payout' and r->'color' = v->'color' and r->'label' = v->'label' and pg_temp.rem(pg_temp.a()) = 900 and pg_temp.bal(pg_temp.a()) = 5000 + (r->>'payout')::bigint, format('roulette %s %s on %s', t, sp, i));
      n := n + ((r->>'payout')::int > 0)::int;
    end loop;
    most := greatest(most, n);
  end loop;
  -- 3
  perform pg_temp.check(most = 18, 'the best spot there is loses 19 pockets of 37');
  perform pg_temp.give(pg_temp.a(), 1000, 5000);
  perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'roulette', 500, '[{"wheel":"european","kind":"red"},{"wheel":"european","kind":"black"}]', null)$q$, '%one spot%', 'red and black');
  perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'roulette', 500, '{"wheel":"european","kind":"red","bets":[{"kind":"black","amount":500}]}', null)$q$, '%unknown bet%', 'a second bet tucked in');
  perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'roulette', 500, '{"wheel":"european","kind":"straight","nums":[1,2,3]}', null)$q$, '%bad numbers%', 'three numbers at 35 to 1');
  perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'roulette', 500, '{"wheel":"european","kind":"dozen","n":[1,2]}', null)$q$, '%pick a dozen%', 'two dozens');
  perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'roulette', 500, '{"kind":"red"}', null)$q$, '%wheel%', 'no wheel');
  perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'roulette', 500, null, null)$q$, '%one spot%', 'no spot');
  perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'roulette', 500, '"red"', null)$q$, '%one spot%', 'not a spot');
  -- 4
  perform pg_temp.give(pg_temp.a(), 1000); sum0 := (select coalesce(sum(bet), 0) from casino_bonus_bets);
  for i in 1 .. 20 loop begin perform casino_bonus_play(pg_temp.a(), case when i % 2 = 0 then 'slots' else 'roulette' end, 70, '{"wheel":"european","kind":"red"}', null); exception when raise_exception then null; end; end loop;
  perform pg_temp.check((select sum(bet) from casino_bonus_bets) - sum0 = 980 and pg_temp.rem(pg_temp.a()) = 20, 'in pieces: 14 of 70, then not enough');
  perform casino_bonus_play(pg_temp.a(), 'slots', 20, null, null); perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'slots', 1, null, null)$q$, '%no bonus bets left%', 'all of it gone');
  perform pg_temp.check(casino_bonus_view(pg_temp.a()) is null, 'and off the page');
  -- 5
  perform pg_temp.give(pg_temp.a(), 100000, 5000);
  foreach t in array array['0', '-5', 'null', '50001'] loop perform pg_temp.no(format('select casino_bonus_play(pg_temp.a(), ''slots'', %s, null, null)', t), '%1 to 50,000%', 'a bet of ' || t); end loop;
  perform pg_temp.give(pg_temp.a(), 100, 5000); perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'slots', 101, null, null)$q$, '%you have 100 in%', 'more than there is, chips in the wallet or not');
  foreach t in array array['blackjack', 'race', 'holdem', 'craps', 'poker', 'sportsbook', ''] loop perform pg_temp.no(format('select casino_bonus_play(pg_temp.a(), %L, 10, null, null)', t), '%Loser Slots and roulette%', 'on ' || t); end loop;
  -- 6
  delete from casino_vip; delete from casino_lord; set constraints all immediate; perform pg_temp.give(pg_temp.a(), 20000000, 90000);
  perform pg_temp.check(casino_total(pg_temp.a()) = 90000 and casino_riding(pg_temp.a()) = 0 and casino_tax_tier(casino_total(pg_temp.a())) is null and not exists (select 1 from casino_vip where user_id = pg_temp.a() and status <> 'none') and not exists (select 1 from casino_lord where active), '20 million in bonus bets: no Vegas, no crown, no club');
  perform casino_bonus_play(pg_temp.a(), 'roulette', 50000, '{"wheel":"european","kind":"red"}', array[1]); set constraints all immediate;
  perform pg_temp.check(pg_temp.bal(pg_temp.a()) = 190000 and exists (select 1 from casino_vip where user_id = pg_temp.a() and status = 'invited'), 'won: real chips, stake too, and Vegas calls');
  perform casino_bonus_play(pg_temp.a(), 'roulette', 50000, '{"wheel":"european","kind":"straight","nums":[1]}', array[1]); set constraints all immediate;
  perform pg_temp.check(pg_temp.bal(pg_temp.a()) = 1990000 and exists (select 1 from casino_lord where active and user_id = pg_temp.a()), 'over a million: the crown');
  perform pg_temp.check((select bool_and(note->>'diamond_bonus' is null) and count(*) = 2 from casino_ledger where user_id = pg_temp.a() and game = 'bonusbet' and delta >= 100000), 'two rows, and nothing on top');
  -- 7
  perform pg_temp.give(pg_temp.a(), 500, 0); perform casino_test.as_user(pg_temp.a());
  perform casino_broke(casino_reload_phrase()); perform pg_temp.check(pg_temp.bal(pg_temp.a()) = 1000 and pg_temp.rem(pg_temp.a()) = 500, 'at 0 with a bonus: the 1,000 reload as always');
  -- 8
  update casino_tier_cfg set enabled = false where part in ('tax', 'share');
  perform pg_temp.check((casino_prizes()->'tax'->'bonus'->>'left')::int = 500 and (casino_bonus_bet('slots', 100)->'bonus'->>'left')::int = 400, 'the tax and the split off: what I have is still mine to bet');
  update casino_tier_cfg set enabled = false where part = 'bonus'; perform pg_temp.no($q$select casino_bonus_bet('slots', 100)$q$, '%off right now%', 'bonus bets off'); perform pg_temp.check(casino_prizes()->'tax' is null, 'and off the page');
  update casino_tier_cfg set enabled = true where part in ('tax', 'share', 'bonus'); perform pg_temp.check((casino_prizes()->'tax'->'bonus'->>'left')::int = 400, 'on again: still there');
  update casino_bonus set expires_at = now() where user_id = pg_temp.a(); perform pg_temp.no($q$select casino_bonus_bet('slots', 100)$q$, '%no bonus bets left%', 'run out, to the second'); perform pg_temp.check(casino_prizes()->'tax'->'bonus' is null, 'and gone');
  update casino_wallets set balance = 20000000 where user_id = pg_temp.b(); insert into casino_tax_notices (user_id, tier, seen_at) values (pg_temp.b(), 'tenm', '2026-01-01') on conflict (user_id, tier) do update set seen_at = '2026-01-01', lapsed = false;
  perform casino_tax_run('2027-02-01 12:00+00'); perform pg_temp.check(pg_temp.rem(pg_temp.a()) = 250000 and (select granted = 250000 and expires_at = casino_bonus_until(now()) from casino_bonus where user_id = pg_temp.a()), 'the next morning''s: what ran out isn''t in it');
  -- 9
  perform casino_arrest_seize('k9', pg_temp.a(), '{}'); perform pg_temp.no($q$select casino_bonus_play(pg_temp.a(), 'slots', 100, null, null)$q$, '%arrest%', 'in custody'); perform pg_temp.check(casino_in_custody(pg_temp.a()), 'and still in'); perform casino_arrest_undo('k9');
  -- 10
  h0 := casino_house(); select count(*) into n from casino_results; perform casino_bonus_play(pg_temp.a(), 'roulette', 50000, '{"wheel":"european","kind":"straight","nums":[1]}', array[1]);
  perform pg_temp.check(casino_house() = h0 and (select count(*) = n from casino_results) and casino_feed()::text not like '%bonusbet%', 'not the house''s loss, not a round, not in the feed');
  perform pg_temp.check((select (p->>'biggest_win')::bigint < 1800000 from jsonb_array_elements(casino_leaderboard()->'players') p where p->>'is_me' = 'true'), 'not a biggest win: it was Picky''s money down');
  -- 11
  perform pg_temp.check(has_function_privilege('authenticated', 'public.casino_bonus_bet(text, bigint, jsonb)', 'execute') and not has_function_privilege('anon', 'public.casino_bonus_bet(text, bigint, jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.casino_bonus_play(uuid, text, bigint, jsonb, int[])', 'execute') and not has_function_privilege('authenticated', 'public.casino_bonus_view(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.casino_tax_shared()', 'execute') and not has_table_privilege('authenticated', 'public.casino_bonus', 'select') and not has_table_privilege('authenticated', 'public.casino_bonus', 'update')
    and not has_table_privilege('authenticated', 'public.casino_bonus_bets', 'select') and not has_table_privilege('anon', 'public.casino_bonus', 'select'), 'one way in, and nobody picks the pocket');
  perform pg_temp.check('casino_bonus_bet' ~ '(_bet2?|_spin|_roll|_deal|_buyin|_solo)$', 'the door and the time-outs read the name');
  perform pg_temp.give(pg_temp.a(), 1000, 0);
end $$;
-- 12: from six connections, all of it each time
do $$
declare i int; went int := 0; d text := 'dbname=' || current_database() || ' host=' || split_part(current_setting('unix_socket_directories'), ',', 1) || ' port=' || current_setting('port') || ' user=postgres'; x text;
begin
  for i in 1 .. 6 loop perform dblink_connect('c' || i, d); end loop;
  for i in 1 .. 6 loop perform dblink_send_query('c' || i, format($q$select public.casino_bonus_play(%L, 'roulette', 1000, '{"wheel":"european","kind":"straight","nums":[1]}', array[1])$q$, pg_temp.a())); end loop;
  for i in 1 .. 6 loop begin select t.x into x from dblink_get_result('c' || i) as t(x text); went := went + 1; exception when others then null; end; perform dblink_disconnect('c' || i); end loop;
  perform pg_temp.check(went = 1, 'six at once: one goes in, not ' || went);
end $$;
select pg_temp.check(pg_temp.bal(pg_temp.a()) = 36000 and pg_temp.rem(pg_temp.a()) = 0, 'and pays once');
