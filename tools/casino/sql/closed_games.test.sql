-- Games closed for now (casino_games_cfg, 20261225200000_casino_cutback.sql): no new seats, nobody's chips stuck, the page
-- hears about it, and a spin's answer carries the same history the history read gives. Run: tools/casino/run.sh closed_games
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute 'select ' || q; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.set_closed(g text, c boolean) returns void language sql security definer as $$ update public.casino_games_cfg set closed = c where game = g $$;
create or replace function pg_temp.house(c boolean) returns text language sql security definer as $$ select public.casino_house(c) $$;
create or replace function pg_temp.sports(v boolean) returns void language sql security definer as $$
  update public.casino_sports_cfg set enabled = v; update public.casino_mkt_cfg set enabled = v; update public.casino_title_cfg set enabled = v $$;
create or replace function pg_temp.riding(g text) returns bigint language sql security definer as $$ select coalesce(sum(riding), 0)::bigint from public.casino_seats where game = g and left_at is null $$;

select pg_temp.sports(true);
set role authenticated;
do $$
declare a uuid := '11111111-1111-1111-1111-111111111111'; b uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; g text; n int := 0;
begin
  perform casino_test.as_user(b); perform public.casino_enter();
  perform casino_test.as_user(a); r := public.casino_enter();
  perform pg_temp.check(r->'closed' = '[]' and public.casino_status()->'closed' = '[]', 'everything open: ' || r::text);

  -- one player is at a hold'em table when it closes
  r := public.casino_holdem_solo(2, 1000);
  perform pg_temp.set_closed('holdem', true);
  perform pg_temp.check(public.casino_status()->'closed' = '[]', 'a table I sit at stays on my page');
  perform pg_temp.check(public.casino_holdem_state()->>'table_id' is not null, 'and still answers');
  perform pg_temp.check(pg_temp.err('public.casino_holdem_buyin(500)') ~ 'closed for now', 'no more chips onto it');
  while (public.casino_holdem_state()->>'table_id') is not null and n < 20 loop perform public.casino_holdem_stand(); n := n + 1; end loop;
  perform pg_temp.check(pg_temp.riding('holdem') = 0, 'standing up brings the chips back');
  perform pg_temp.check(public.casino_status()->'closed' = '["holdem"]', 'then it is closed for me too');
  perform pg_temp.check(pg_temp.err('public.casino_holdem_solo(2, 1000)') = 'casino: Hold''em is closed for now.', 'no new bot table');

  perform casino_test.as_user(b);
  perform pg_temp.check(public.casino_enter()->'closed' = '["holdem"]', 'closed on the way in');
  perform pg_temp.check(pg_temp.err('public.casino_sit(''holdem'')') = 'casino: Hold''em is closed for now.', 'no new seat');
  perform pg_temp.check((public.casino_sit('race', true)->>'solo')::boolean, 'the races are still on');
  perform public.casino_leave('race');
  perform pg_temp.set_closed('race', true);
  perform pg_temp.check(pg_temp.err('public.casino_sit(''race'', true)') = 'casino: The races are closed for now.', 'now they are not');
  perform pg_temp.check((public.casino_sit('blackjack', true)->>'solo')::boolean, 'blackjack is');
  perform public.casino_leave('blackjack');
  perform pg_temp.set_closed('floor', true);
  perform pg_temp.check(pg_temp.err('public.casino_sit(''blackjack'', false)') = 'casino: Shared tables are closed for now. Play solo.', 'no shared table');
  perform pg_temp.check(pg_temp.err('public.casino_join_request(1)') ~ 'closed for now', 'nobody to ask');
  perform pg_temp.check((public.casino_sit('blackjack', true)->>'solo')::boolean, 'solo still is');
  perform pg_temp.check(public.casino_status()->'closed' = '["floor", "holdem", "race"]', 'the page knows');
  perform pg_temp.set_closed('floor', false);
  perform pg_temp.sports(false);
  perform pg_temp.check(public.casino_status()->'closed' = '["holdem", "race", "sportsbook"]', 'the Sports tab too: ' || (public.casino_status()->'closed')::text);
  perform pg_temp.set_closed('holdem', false); perform pg_temp.set_closed('race', false); perform pg_temp.sports(true);
  perform pg_temp.check(public.casino_status()->'closed' = '[]' and public.casino_holdem_solo(1, 400) is not null, 'open again');

  r := public.casino_roulette_spin('european', '[{"kind":"red","amount":10}]');
  perform pg_temp.check(r->'history' = public.casino_history('roulette') and (r#>>'{history,0,summary,pocket}')::int = (r->>'pocket')::int, 'the spin brought the history, itself first');
  foreach g in array array['classic', 'tailgate'] loop
    r := public.casino_slot_spin(g, 20);
    perform pg_temp.check(r->'history' = public.casino_history('slots') and jsonb_array_length(r->'history') > 0, g || ' too');
  end loop;

  -- the whole casino: nothing new, but a hand in play is finished first
  perform casino_test.as_user(b); perform public.casino_leave('blackjack');
  while (public.casino_holdem_state()->>'table_id') is not null loop perform public.casino_holdem_stand(); end loop;
  r := public.casino_sit('blackjack', true); r := public.casino_bj_bet(100);
  perform pg_temp.house(true);
  perform casino_test.as_user(a);
  while (public.casino_status()->>'riding')::bigint > 0 loop perform public.casino_holdem_stand(); end loop;
  perform pg_temp.check(public.casino_enter()->'closed' ? 'house' and public.casino_status()->'closed' ? 'house', 'the whole place, for whoever has nothing out');
  foreach g in array array['public.casino_slot_spin(''classic'', 20)', 'public.casino_roulette_spin(''european'', ''[{"kind":"red","amount":10}]'')', 'public.casino_sit(''blackjack'', true)',
                           'public.casino_vp_deal(10)', 'public.casino_daily_claim()', 'public.casino_feed()'] loop
    perform pg_temp.check(pg_temp.err(g) = 'casino: The casino is closed for now. Your Picky Bucks are safe.', g || ': ' || coalesce(pg_temp.err(g), 'ran'));
  end loop;
  perform casino_test.as_user(b);
  if (public.casino_status()->>'riding')::bigint > 0 then   -- not a dealt blackjack
    perform pg_temp.check(not public.casino_status()->'closed' ? 'house' and not public.casino_status()->'closed' ? 'blackjack' and public.casino_status()->'closed' ? 'slots', 'my hand keeps my table on the page, and only that');
    n := 0;
    while (public.casino_status()->>'riding')::bigint > 0 and n < 9 loop perform pg_temp.err('public.casino_bj_act(''' || case when n = 0 then 'no_insurance' else 'stand' end || ''')'); n := n + 1; end loop;
  end if;
  perform pg_temp.check(public.casino_status()->'closed' ? 'house' and pg_temp.err('public.casino_bj_bet(100)') ~ 'closed for now', 'and then it is closed: ' || public.casino_status()::text);
end $$;
reset role;
-- time away costs nobody an offer or a streak
do $$
declare a uuid := '11111111-1111-1111-1111-111111111111'; b uuid := '44444444-4444-4444-4444-444444444444'; d date := public.casino_chicago_day(); x bigint; t text; o1 bigint; o2 bigint;
begin
  select public.casino_house(false) into t;
  perform pg_temp.check(public.casino_house(false) = 'already open', 'open once');
  delete from public.casino_daily_claims where user_id in (a, b);
  insert into public.casino_daily_claims (user_id, day, streak, amount) values (a, d - 6, 9, 0), (b, d - 9, 4, 0);
  o1 := public.casino_promo_issue(a, 'free_spins', '{"n": 5, "bet": 100}'::jsonb, 'test', 'test', null, 48, 'promo');
  o2 := public.casino_promo_issue(b, 'free_spins', '{"n": 5, "bet": 100}'::jsonb, 'test', 'test', null, 48, 'promo');
  update public.casino_promo_offers set expires_at = now() - interval '1 hour' where id = o2;
  perform public.casino_house(true);
  perform pg_temp.check((select expires_at > now() + interval '300 days' from public.casino_promo_offers where id = o1), 'on hold');
  update public.casino_games_cfg set closed_at = now() - interval '5 days' where game = 'house';   -- five days go by
  update public.casino_promo_offers set expires_at = expires_at - interval '5 days' where id = o1;
  select sum(balance) into x from public.casino_wallets;
  perform public.casino_house(false);
  perform pg_temp.check((select expires_at between now() + interval '47 hours' and now() + interval '49 hours' from public.casino_promo_offers where id = o1), 'two days left, as before');
  perform pg_temp.check((select expires_at < now() from public.casino_promo_offers where id = o2), 'one that had run out stays out');
  perform pg_temp.check((public.casino_daily_view(a)->>'next_streak')::int = 10, 'the streak goes on: ' || public.casino_daily_view(a)::text);
  perform pg_temp.check((public.casino_daily_view(b)->>'next_streak')::int = 1, 'one already broken stays broken');
  perform pg_temp.check((select sum(balance) from public.casino_wallets) = x, 'no chips moved');
end $$;
select pg_temp.check(not has_table_privilege('authenticated', 'public.casino_games_cfg', 'select') and not has_function_privilege('authenticated', 'public.casino_history_rows(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.casino_closed(uuid)', 'execute'), 'nothing new to call from outside');
