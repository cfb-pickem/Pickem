-- The Sportsbook can't be gamed (20261224160000_casino_sports_fair.sql). Run: tools/casino/run.sh sportsbook_fair
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
\set L '''11111111-1111-1111-1111-111111111111'''
create or replace function pg_temp.l() returns uuid language sql immutable as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
create or replace function pg_temp.leg(g bigint, m text, p text) returns jsonb language sql as $$
  select jsonb_build_object('game', g, 'market', m, 'pick', p, 'line', q.line, 'price', q.price)
    from public.casino_sports_games x, lateral public.casino_sports_quote(x, m, p) q where x.id = g $$;
-- 'ok', 'changed', or the refusal in words
create or replace function pg_temp.bet(stake bigint, variadic legs jsonb[]) returns text language plpgsql as $$
declare r jsonb; begin
  r := public.casino_sports_place(pg_temp.l(), to_jsonb(legs), stake, gen_random_uuid(), now());
  return case when (r->>'ok')::boolean then 'ok' else r->>'reason' end;
exception when others then return sqlerrm; end $$;
create or replace function pg_temp.ref(i bigint, ml numeric, sp numeric, spp numeric, tot numeric, totp numeric, home text default null, age int default 0) returns jsonb language sql as $$
  select public.casino_sports_refs_push(jsonb_build_object('games', jsonb_build_array(jsonb_build_object('id', i::text, 'home_id', coalesce(home, 'h' || i), 'age', age,
    'ml', ml, 'spread', case when sp is not null then jsonb_build_array(sp, spp) end, 'total', case when tot is not null then jsonb_build_array(tot, totp) end)))) $$;
create or replace function pg_temp.clear() returns void language sql as $$ update public.casino_sports_tickets set status = 'refunded', settled_at = now() where status = 'open' $$;

set role authenticated; select casino_test.as_user(:L); select public.casino_enter(); reset role;
update public.casino_sports_cfg set enabled = true, live_enabled = true where id;
insert into public.casino_sports_games (id, league, day, start_at, home_id, away_id, home, away, read_at, lines_at, spread_home, spread_home_px, spread_away_px, total, over_px, under_px, ml_home, ml_away)
select i, lg, current_date, now() + make_interval(hours => h), 'h' || i, 'a' || i, 'Home' || i, 'Away' || i, now(), now(), -3.5, -110, -110, 45.5, -110, -110, -170, 145
  from (values (1, 'nfl', 5), (2, 'cfb', 5), (3, 'nba', 2), (4, 'nfl', 200)) x(i, lg, h);

-- ---------- 1. pregame prices against the market
update public.casino_sports_cfg set price_check = true where id;
select pg_temp.eq(pg_temp.leg(1, 'ml', 'home'), null, 'a price nobody checked is not offered');
select pg_temp.check(pg_temp.ref(1, 0.61, -3.5, 0.5, 45.5, 0.5)->'want' @> '[{"id": "1", "spread": -3.5, "total": 45.5}]', 'the answer says which lines to check');
select pg_temp.eq(pg_temp.leg(1, 'ml', 'home')->>'price', '-170', 'checked: offered');
select pg_temp.eq(pg_temp.bet(100, pg_temp.leg(1, 'spread', 'home')), 'ok', 'and bet');
select pg_temp.clear();
-- the star is out: the market moved, ESPN's line hasn't. -110 implies 52.4%, the market says 56%.
update public.casino_sports_feed set fetched_at = now(); insert into public.casino_sports_feed (league, day, fetched_at, events) values ('nfl', current_date, now() - interval '55 seconds', 3);
create temp table old as select pg_temp.leg(1, 'spread', 'away') as away, pg_temp.leg(1, 'spread', 'home') as home;
select pg_temp.ref(1, 0.61, -3.5, 0.44, 45.5, 0.5);
select pg_temp.eq(pg_temp.leg(1, 'spread', 'away'), null, 'the slow price is gone');
select pg_temp.eq(pg_temp.bet(100, (select away from old)), 'changed', 'and the server won''t take it from an open slip');
select pg_temp.eq(pg_temp.bet(100, (select home from old)), 'changed', 'nor the other side: the line itself is wrong');
select pg_temp.check(pg_temp.leg(1, 'total', 'over') is not null and pg_temp.leg(1, 'ml', 'away') is not null, 'the other markets stay');
select pg_temp.check(fetched_at < now() - interval '50 minutes', 'ESPN is asked again right away') from public.casino_sports_feed where league = 'nfl';
select pg_temp.eq(pg_temp.bet(50, '{"game": 2, "market": "ml", "pick": "home", "line": null, "price": -170}', pg_temp.leg(1, 'ml', 'home')), 'changed', 'no parlay with an unchecked leg either');
select pg_temp.ref(1, 0.61, -3.5, 0.473, 45.5, 0.5);
select pg_temp.check(pg_temp.leg(1, 'spread', 'away') is not null, 'half a cent of noise is fine: 52.4 against 52.7');
select pg_temp.ref(1, 0.61, -4.5, 0.5, 45.5, null);
select pg_temp.check(pg_temp.leg(1, 'spread', 'home') is null and pg_temp.leg(1, 'total', 'over') is null, 'a check of another line, or of nothing, is no check');
select pg_temp.ref(1, 0.61, -3.5, 0.5, 45.5, 0.5, null, 170000); select pg_temp.check(pg_temp.leg(1, 'ml', 'home') is not null, 'five hours out: a check is good for 3 minutes');
select pg_temp.ref(1, 0.61, -3.5, 0.5, 45.5, 0.5, null, 190000); select pg_temp.eq(pg_temp.leg(1, 'ml', 'home'), null, 'and no longer');
select pg_temp.ref(3, 0.61, -3.5, 0.5, 45.5, 0.5, null, 80000); select pg_temp.eq(pg_temp.leg(3, 'ml', 'home'), null, 'within 3 hours of the start: 75 seconds');
select pg_temp.ref(1, 0.39, 3.5, 0.5, 45.5, 0.5, 'a1'); select pg_temp.eq(pg_temp.leg(1, 'ml', 'home')->>'price', '-170', 'sides swapped by the feed are turned back');
select pg_temp.ref(1, 0.61, -3.5, 0.5, 45.5, 0.5, 'zz'); select pg_temp.ref(2, 0.61, -3.5, 0.5, 45.5, 0.5); select pg_temp.ref(3, 0.61, -3.5, 0.5, 45.5, 0.5); select pg_temp.ref(4, 0.61, -3.5, 0.5, 45.5, 0.5);
set role authenticated; select casino_test.as_user(:L);
create temp table st as select public.casino_sports_state() as s; reset role;
select pg_temp.eq((select jsonb_array_length(s->'games') from st), 4, 'the board shows what can be bet');
update public.casino_sports_refs set ml = 0.70 where game_id = 2;
set role authenticated; create temp table st2 as select public.casino_sports_state() as s; reset role;
select pg_temp.eq((select x->>'ml' from st2, jsonb_array_elements(s->'games') x where x->>'id' = '2'), null, 'and hides what can''t');
select pg_temp.check((public.casino_sports_price_health() @> '{"on": true, "lines": 12, "offered": 11, "sure": 0}'), 'health counts both');
-- both sides of everything offered always cost more than they pay
select pg_temp.check(bool_and(1 / public.casino_sports_chance(a) > 1 and public.casino_sports_chance(a) + public.casino_sports_chance(b) > 1), 'no two-way arbitrage')
  from (select ml_home a, ml_away b from public.casino_sports_games union all select over_px, under_px from public.casino_sports_games) x;
update public.casino_sports_cfg set price_check = false where id;

-- ---------- 4. no sure wins: the line moved a lot, and the other side now locks in a profit
select pg_temp.eq(pg_temp.bet(1000, pg_temp.leg(1, 'ml', 'away')), 'ok', '+145 on the underdog');
update public.casino_sports_games set ml_home = 120, ml_away = -140 where id = 1;       -- now the favorite
select pg_temp.check(pg_temp.bet(1100, pg_temp.leg(1, 'ml', 'home')) like '%win no matter what%', '1000 at +145 and 1100 at +120 pay over 2100 either way: refused');
select pg_temp.eq((select balance from public.casino_wallets where user_id = :L), (8900)::bigint, 'and nothing was taken');
select pg_temp.eq(pg_temp.bet(300, pg_temp.leg(1, 'ml', 'home')), 'ok', 'a smaller hedge is an honest bet');
select pg_temp.check(pg_temp.bet(800, pg_temp.leg(1, 'ml', 'home')) like '%win no matter what%', 'but not in slices that add up to one');
select pg_temp.check(pg_temp.bet(800, pg_temp.leg(1, 'ml', 'home'), pg_temp.leg(2, 'ml', 'home')) like '%win no matter what%', 'nor hidden in a parlay');
select pg_temp.eq(pg_temp.bet(1000, pg_temp.leg(1, 'ml', 'away')), 'ok', 'more of the same side is always fine');
select pg_temp.eq(pg_temp.bet(500, pg_temp.leg(2, 'ml', 'home')), 'ok', 'and so is another game');
select pg_temp.clear(); update public.casino_wallets set balance = 10000 where user_id = :L;
-- a free middle: over 45.5 now, under 52.5 later. Outside the gap it costs the vig, so it's a real bet.
select pg_temp.eq(pg_temp.bet(1100, pg_temp.leg(1, 'total', 'over')), 'ok', 'over 45.5');
update public.casino_sports_games set total = 52.5 where id = 1;
select pg_temp.eq(pg_temp.bet(1100, pg_temp.leg(1, 'total', 'under')), 'ok', 'a middle that costs money outside the gap is honest');
select pg_temp.clear(); update public.casino_sports_games set total = 45.5, over_px = 105 where id = 1;
select pg_temp.eq(pg_temp.bet(1000, pg_temp.leg(1, 'total', 'over')), 'ok', 'over 45.5 at +105');
update public.casino_sports_games set total = 52.5, under_px = 105 where id = 1;
select pg_temp.check(pg_temp.bet(1000, pg_temp.leg(1, 'total', 'under')) like '%win no matter what%', 'one that costs nothing is not');
select pg_temp.clear();
-- spread and winner together: away +7.5 and home to win. A close home win pays both, the rest one of them.
update public.casino_sports_games set spread_home = -7.5, spread_away_px = 110, ml_home = 110 where id = 1;
select pg_temp.eq(pg_temp.bet(1000, pg_temp.leg(1, 'spread', 'away')), 'ok', 'away +7.5 at +110');
select pg_temp.check(pg_temp.bet(1000, pg_temp.leg(1, 'ml', 'home')) like '%win no matter what%', 'across two markets of one game');
select pg_temp.clear();
-- pregame and in-game together
select pg_temp.eq(pg_temp.bet(1000, pg_temp.leg(3, 'ml', 'away')), 'ok', 'pregame +145 on the away side');
update public.casino_sports_games set status = 'in', start_at = now() - interval '1 hour', home_score = 40, away_score = 60 where id = 3;
insert into public.casino_sports_live (game_id, at, home_score, away_score, ml_bid, ml_ask) values (3, clock_timestamp(), 40, 60, 0.30, 0.31);
create or replace function pg_temp.live(stake bigint) returns text language plpgsql as $$
declare r jsonb; begin set local role authenticated; perform casino_test.as_user(pg_temp.l()); r := public.casino_sports_live_bet(3, 'ml', 'home', null, 203, stake, gen_random_uuid()); reset role; return r->>'ok';
exception when others then reset role; return sqlerrm; end $$;
select pg_temp.check(pg_temp.live(1000) like '%win no matter what%', 'in-game against a pregame ticket');
select pg_temp.eq(pg_temp.live(300), 'true', 'a small one is fine');
select pg_temp.clear();
-- the arithmetic against brute force: 150 random books on one game, every score from 0-0 to 70-70
create temp table rnd as with u as (select setseed(0.42)) select n, jsonb_agg(jsonb_build_object('market', mk, 'pick', pk, 'line', case mk when 'ml' then null when 'total' then 30 + (r1 * 40)::int / 2.0 else (r1 * 40)::int / 2.0 - 10 end, 'stake', 100, 'pays', 250 + (r2 * 350)::int)) as b
  from (select n, i, (array['ml', 'spread', 'total'])[1 + (random() * 2.99)::int % 3] as mk, random() as r1, random() as r2, random() as r3 from u, generate_series(1, 150) n, generate_series(1, 3) i) a
  cross join lateral (select case when mk = 'total' then case when r3 < .5 then 'over' else 'under' end else case when r3 < .5 then 'home' else 'away' end end as pk) p group by n;
create temp table verdict (n int, got boolean, want boolean);
do $$ declare r record; e jsonb; got boolean; want boolean; tid bigint; begin
  for r in select * from rnd loop
    delete from public.casino_sports_legs where game_id = 4; perform pg_temp.clear();
    alter table public.casino_sports_legs disable trigger casino_sports_legs_fair;
    for e in select * from jsonb_array_elements(r.b) loop
      insert into public.casino_sports_tickets (user_id, key, stake, pays) values (pg_temp.l(), gen_random_uuid(), 100, (e->>'pays')::bigint) returning id into tid;
      insert into public.casino_sports_legs (ticket_id, game_id, market, pick, line, price, kickoff, home_id, away_id) values (tid, 4, e->>'market', e->>'pick', (e->>'line')::numeric, 100, now(), 'h4', 'a4');
    end loop;
    alter table public.casino_sports_legs enable trigger casino_sports_legs_fair;
    got := public.casino_sports_sure_win(pg_temp.l(), 4);
    select min(back) >= 300 into want from (
      select sum(case when d > 0 then l.pays when d = 0 then 100 else 0 end) as back
        from generate_series(0, 70) h, generate_series(0, 70) a, jsonb_to_recordset(r.b) l(market text, pick text, line numeric, pays numeric),
             lateral (select case when market = 'total' then (h + a - line) * case when pick = 'over' then 1 else -1 end
                                  else (h - a) * case when pick = 'home' then 1 else -1 end + coalesce(line, 0) end as d) z
       group by h, a) y;
    insert into verdict values (r.n, got, want);
  end loop; end $$;
select pg_temp.eq((select count(*)::int from verdict where got <> want), 0, 'sure_win() agrees with every score played out');
select pg_temp.check((select count(*) from verdict where want) between 5 and 295, 'and the sample had both kinds');

-- ---------- 5. one game listed twice
insert into public.casino_sports_games (id, league, day, start_at, home_id, away_id, home, away, read_at, lines_at, ml_home, ml_away)
values (12, 'cfb', current_date, now() + interval '6 hours', 'a2', 'h2', 'x', 'y', now(), now(), 145, -170);
select pg_temp.clear();
select pg_temp.check(pg_temp.bet(100, pg_temp.leg(2, 'ml', 'home'), pg_temp.leg(12, 'ml', 'away')) like '%same game%', 'the same game under two numbers is not a parlay');
select pg_temp.check(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f || ' is not for players')
  from unnest(array['public.casino_sports_refs_push(jsonb)', 'public.casino_sports_priced(public.casino_sports_games)', 'public.casino_sports_quote(public.casino_sports_games, text, text)', 'public.casino_sports_price_health(timestamptz)',
    'public.casino_sports_sure_win(uuid, bigint, jsonb)', 'public.casino_sports_ask_close(bigint, text, text)', 'public.casino_sports_asks_expire()']) f;
select pg_temp.check(not has_table_privilege('authenticated', 'public.casino_sports_refs', 'select'), 'nor the market''s numbers');
