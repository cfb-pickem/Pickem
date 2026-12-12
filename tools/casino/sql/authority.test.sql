-- Server authority: the page can't send an outcome, a payout or a balance, and
-- every public RPC of the new games validates what it does take.
-- Run with tools/casino/run.sh authority. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
-- p_sql must raise a 'casino: ...' error (or, with p_priv, a privilege error).
create or replace function pg_temp.refused(p_sql text, p_like text default 'casino:%') returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL: accepted: %', p_sql;
exception
  when insufficient_privilege then
    if p_like <> 'priv' then raise exception 'FAIL: % -> privilege error, wanted %', p_sql, p_like; end if;
  when raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if p_like = 'priv' or sqlerrm not like p_like then raise exception 'FAIL: % -> % (wanted %)', p_sql, sqlerrm, p_like; end if;
end $$;
grant execute on function pg_temp.refused(text, text) to anon, authenticated;

-- 1. Nothing a signed-in page can call takes an outcome, a target user or money
--    to credit. Every casino function the authenticated role may execute is
--    listed here by name; anything new must be added on purpose.
do $$
declare bad text; leak text;
begin
  select string_agg(p.proname || '(' || array_to_string(p.proargnames, ',') || ')', '; ') into bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'casino\_%'
     and has_function_privilege('authenticated', p.oid, 'execute')
     and p.proargnames && array['p_uid', 'p_user', 'p_stops', 'p_deck', 'p_shoe', 'p_pocket', 'p_d1', 'p_d2', 'p_dice',
                                'p_payout', 'p_balance', 'p_delta', 'p_result', 'p_outcome', 'p_rand', 'p_r', 'p_order', 'p_fill', 'p_award'];
  perform pg_temp.check(bad is null, 'page-callable functions taking outcomes or users: ' || coalesce(bad, ''));
  select string_agg(p.proname, ', ') into leak
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'casino\_%' and has_function_privilege('anon', p.oid, 'execute')
     and p.proname not in ('casino_status', 'casino_badges', 'casino_leaderboard', 'casino_lords', 'casino_public');
  perform pg_temp.check(leak is null or leak not similar to '%(slot|vpx|roulette|craps|bj_bet2|jackpot|jp_|history|rand|shuffle)%',
    'anon can run: ' || coalesce(leak, ''));
end $$;

-- 2. The internals refuse the page outright.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.refused($q$select public.casino_rand_int(10)$q$, 'priv');
select pg_temp.refused($q$select public.casino_shuffle(52)$q$, 'priv');
select pg_temp.refused($q$select public.casino_jp_contribute('11111111-1111-1111-1111-111111111111', 'slots', 100, 'grand')$q$, 'priv');
select pg_temp.refused($q$select public.casino_jp_award('11111111-1111-1111-1111-111111111111', 'grand', 'poker', 'royal', 5000)$q$, 'priv');
select pg_temp.refused($q$select public.casino_jp_pay('11111111-1111-1111-1111-111111111111', 'grand', 'poker', 'royal', 5000, null)$q$, 'priv');
select pg_temp.refused($q$select public.casino_jackpot_unposted()$q$, 'priv');
select pg_temp.refused($q$select public.casino_jackpot_mark_posted(1)$q$, 'priv');
select pg_temp.refused($q$select public.casino_result_log('11111111-1111-1111-1111-111111111111', 'slots', 'x', 1, 1000000, null)$q$, 'priv');
select pg_temp.refused($q$select public.casino_slot_resolve('11111111-1111-1111-1111-111111111111', 'tailgate', 100, '{0,0,0,0,0}')$q$, 'priv');
select pg_temp.refused($q$select public.casino_slot_play(public.casino_slot_machines()->'tailgate', 100, '{0,0,0,0,0}', true, false)$q$, 'priv');
select pg_temp.refused($q$select public.casino_vpx_start('11111111-1111-1111-1111-111111111111', 'job', 5, 1, '{0,9,10,11,12}')$q$, 'priv');
select pg_temp.refused($q$select public.casino_vpx_finish('11111111-1111-1111-1111-111111111111', '{0,1,2,3,4}')$q$, 'priv');
select pg_temp.refused($q$select public.casino_vpx_double_start('11111111-1111-1111-1111-111111111111', '{0,1,2,3,4}')$q$, 'priv');
select pg_temp.refused($q$select public.casino_roulette_resolve('11111111-1111-1111-1111-111111111111', 'european', '[{"kind": "red", "amount": 5}]', 1)$q$, 'priv');
select pg_temp.refused($q$select public.casino_craps_resolve('11111111-1111-1111-1111-111111111111', '[{"kind": "field", "amount": 5}]', 6, 6)$q$, 'priv');
select pg_temp.refused($q$select public.casino_bj_place2('11111111-1111-1111-1111-111111111111', 100, 0, 0, '{0,9,12,6}')$q$, 'priv');
select pg_temp.refused($q$select public.casino_bj_shoe('{}', '{0,9,12,6}')$q$, 'priv');
select pg_temp.refused($q$select public.casino_bj_after_insurance(1)$q$, 'priv');
select pg_temp.refused($q$select public.casino_apply('11111111-1111-1111-1111-111111111111', 'jackpot', 500000, null)$q$, 'priv');
select pg_temp.refused($q$select * from public.casino_jackpots$q$, 'priv');
select pg_temp.refused($q$select * from public.casino_jackpot_wins$q$, 'priv');
select pg_temp.refused($q$select * from public.casino_results$q$, 'priv');
select pg_temp.refused($q$update public.casino_jackpots set amount = 0$q$, 'priv');
reset role;

-- 3. The public RPCs check every input.
select casino_test.as_user('11111111-1111-1111-1111-111111111111'), public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'), public.casino_enter();
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
-- slots
select pg_temp.refused($q$select public.casino_slot_spin('nope', 100)$q$);
select pg_temp.refused($q$select public.casino_slot_spin(null, 100)$q$);
select pg_temp.refused($q$select public.casino_slot_spin('tailgate', 0)$q$);
select pg_temp.refused($q$select public.casino_slot_spin('tailgate', -5)$q$);
select pg_temp.refused($q$select public.casino_slot_spin('tailgate', null)$q$);
select pg_temp.refused($q$select public.casino_slot_spin('tailgate', 50020)$q$, 'casino: bets are 1 to 50,000%');
select pg_temp.refused($q$select public.casino_slot_spin('tailgate', 30)$q$, 'casino: this machine bets in steps of 20%');
select pg_temp.refused($q$select public.casino_slot_spin('goldrush', 20)$q$, 'casino: this machine bets in steps of 25%');
select pg_temp.refused($q$select public.casino_slot_spin('tailgate', 1000000000)$q$);
-- video poker
select pg_temp.refused($q$select public.casino_vpx_deal('stud', 5, 1)$q$);
select pg_temp.refused($q$select public.casino_vpx_deal('job', 0, 1)$q$);
select pg_temp.refused($q$select public.casino_vpx_deal('job', 6, 1)$q$);
select pg_temp.refused($q$select public.casino_vpx_deal('job', 5, 0)$q$);
select pg_temp.refused($q$select public.casino_vpx_deal('job', 5, 20000)$q$, 'casino: bets are 1 to 50,000%');
select pg_temp.refused($q$select public.casino_vpx_draw('{0}')$q$);
select pg_temp.refused($q$select public.casino_vpx_double()$q$);
select pg_temp.refused($q$select public.casino_vpx_pick(1)$q$);
select public.casino_vpx_deal('job', 5, 1);
select pg_temp.refused($q$select public.casino_vpx_draw('{5}')$q$);
select pg_temp.refused($q$select public.casino_vpx_draw('{-1}')$q$);
select pg_temp.refused($q$select public.casino_vpx_draw('{0,null}')$q$);
select pg_temp.refused($q$select public.casino_vpx_double()$q$);
select pg_temp.check(public.casino_vpx_state()::text not like '%"deck"%', 'video poker view never shows the deck');
select public.casino_vpx_draw('{0,1,2,3,4}');
select pg_temp.refused($q$select public.casino_vpx_draw('{0,1,2,3,4}')$q$);
-- roulette
select pg_temp.refused($q$select public.casino_roulette_spin('triple', '[{"kind": "red", "amount": 5}]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', null)$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '{"kind": "red", "amount": 5}')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind": "red", "amount": 0}]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind": "red", "amount": -5}]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind": "red", "amount": 2.5}]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind": "red", "amount": "5"}]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind": "red", "amount": 5, "pocket": 1}]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind": "straight", "nums": [37], "amount": 5}]')$q$);
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind": "red", "amount": 30000}, {"kind": "black", "amount": 30000}]')$q$,
  'casino: bets are 1 to 50,000%');
select pg_temp.refused(format('select public.casino_roulette_spin(%L, %L)', 'european',
  (select jsonb_agg(jsonb_build_object('kind', 'straight', 'nums', jsonb_build_array(i % 37), 'amount', 1)) from generate_series(1, 41) i)));
-- craps
select pg_temp.refused($q$select public.casino_craps_roll('[{"kind": "field", "amount": 0}]')$q$);
select pg_temp.refused($q$select public.casino_craps_roll('[{"kind": "field", "amount": 5, "dice": [6, 6]}]')$q$);
select pg_temp.refused($q$select public.casino_craps_roll('[{"kind": "field", "amount": 60000}]')$q$, 'casino: bets are 1 to 50,000%');
select pg_temp.refused($q$select public.casino_craps_take_down('pass')$q$);
-- blackjack side bets
select public.casino_sit('blackjack', true);
select pg_temp.refused($q$select public.casino_bj_bet2(100, 101, 0)$q$);
select pg_temp.refused($q$select public.casino_bj_bet2(100, 0, -1)$q$);
select pg_temp.refused($q$select public.casino_bj_bet2(0, 0, 0)$q$);
select pg_temp.refused($q$select public.casino_bj_bet2(null, 0, 0)$q$);
select pg_temp.refused($q$select public.casino_bj_act('peek')$q$);
reset role;

-- 4. History: the caller's own last 20, nobody else's.
do $$
declare h jsonb;
begin
  perform casino_test.as_user('44444444-4444-4444-4444-444444444444');
  for i in 1 .. 25 loop perform public.casino_roulette_spin('american', '[{"kind": "even", "amount": 1}]'); end loop;
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
  perform public.casino_roulette_spin('european', '[{"kind": "odd", "amount": 1}]');
  h := public.casino_history('roulette');
  perform pg_temp.check(jsonb_array_length(coalesce(h->'results', h)) = 1, 'only my roulette spin: ' || h::text);
  perform casino_test.as_user('44444444-4444-4444-4444-444444444444');
  h := public.casino_history('roulette');
  perform pg_temp.check(jsonb_array_length(coalesce(h->'results', h)) = 20, 'last 20 only');
  perform pg_temp.check(public.casino_history('nope') is not null, 'unknown game is an empty list, not an error');
end $$;
-- anon: nothing.
set role anon;
select casino_test.as_user(null);
select pg_temp.refused($q$select public.casino_slot_spin('tailgate', 100)$q$, 'priv');
select pg_temp.refused($q$select public.casino_history('roulette')$q$, 'priv');
select pg_temp.refused($q$select public.casino_jackpots_view()$q$, 'priv');
reset role;
-- Books balance after all of it.
select pg_temp.check(not exists (
  select 1 from public.casino_wallets w
   where w.balance <> (select coalesce(sum(delta), 0) from public.casino_ledger l where l.user_id = w.user_id)), 'wallets = ledger sums');
select 'authority: all passed';

-- 5. Outcomes come from secure randomness: no casino function calls random()
--    except the ones listed (cosmetic or bot-only), and every new draw goes
--    through casino_rand_int / casino_shuffle.
do $$
declare odd text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into odd
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'casino\_%' and p.prosrc ~ '\mrandom\(\)'
     and p.proname not in (
       'casino_race_new_card',      -- which six horses and silks make the card (prices come from the card)
       'casino_race_resolve',       -- the animation seed only; the order comes from casino_race_draw
       'casino_holdem_equity',      -- bots estimating their equity
       'casino_holdem_bot_move',    -- bot decisions
       'casino_holdem_add_bot',     -- bot names and playing style
       'casino_holdem_turn',        -- bot thinking delay
       'casino_bj_shuffle');        -- the old per-hand shuffle, no longer called (tables keep a shoe)
  perform pg_temp.check(odd is null, 'outcome code still on random(): ' || coalesce(odd, ''));
  perform pg_temp.check(not exists (select 1 from pg_proc where proname = 'casino_bj_deal_internal' and prosrc like '%casino_bj_shuffle%'),
    'blackjack deals from the table shoe');
end $$;
select 'authority rng: passed';
