-- Picky's promo desk (20261212200000_casino_promos.sql). Run: tools/casino/run.sh promos
-- Every offer kind end to end through the real page RPCs: issue -> redeem (casino_offer_redeem
-- as the player) -> the exact credit (or, for armed kinds, the real game event: a statement
-- reload, a stacked blackjack hand, a slots spin) -> second redeem refused -> expired refused.
-- Then the pre-send validator, the dry-run preview, the canary (must leave nothing behind),
-- opt-outs, the stats the runner targets on, grants, and the commissioner dashboard.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.offer(i bigint) returns public.casino_promo_offers language sql as $$
  select * from public.casino_promo_offers where id = i $$;
create or replace function pg_temp.issue(u uuid, k text, p jsonb, hrs int default 72) returns bigint language sql as $$
  select public.casino_promo_issue(u, k, p, 'test-seg', 'test why', null, hrs) $$;
grant execute on function pg_temp.bal(uuid) to authenticated;

-- The house-wide giveaway budget (20261213071500) has its own test (daily.test.sql); lift it here.
update public.casino_giveaway_cfg set value = 1000000000 where key in ('day_cap', 'week_cap', 'player_day_cap');

-- L = Loser (team 1), A = Seeded (team 2), C = the commissioner (team 5)
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('22222222-2222-2222-2222-222222222222'); select public.casino_enter();
select casino_test.as_user('66666666-6666-6666-6666-666666666666'); select public.casino_enter();
reset role;

-- ---------- issue: bounds ----------
select pg_temp.check(pg_temp.err($$public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'free_chips', '{"amount": 999999}', 's', 'w')$$) like '%out of bounds%', 'chips over the cap refused');
select pg_temp.check(pg_temp.err($$public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'nope', '{}', 's', 'w')$$) like '%unknown offer kind%', 'unknown kind refused');
select pg_temp.check(pg_temp.err($$public.casino_promo_issue('33333333-3333-3333-3333-333333333333', 'free_chips', '{"amount": 500}', 's', 'w')$$) like '%no wallet%', 'no wallet, no offer');
select pg_temp.check(pg_temp.err($$public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'free_chips', '{"amount": 500}', 's', 'w', null, 0)$$) like '%expiry%', 'zero-hour expiry refused');

select pg_temp.check(pg_temp.err($$public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'bounce_back', '{"amount": 30000, "loss": 200000, "pct": 15}', 's', 'w')$$) like '%out of bounds%', 'bounce-back over the chips cap refused');

-- ---------- CHIPS (free_chips, comeback, streak, bounce_back): redeem = exact credit, once ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; k text; i bigint; b0 bigint; r jsonb;
begin
  foreach k in array array['free_chips', 'comeback', 'streak', 'bounce_back'] loop
    i := pg_temp.issue(L, k, case k when 'bounce_back' then '{"amount": 2500, "loss": 77000, "pct": 15}' else '{"amount": 2500}' end::jsonb);
    perform pg_temp.check((pg_temp.offer(i)).team_id = 1, k || ': offer carries the team');
    b0 := pg_temp.bal(L);
    perform casino_test.as_user(L);
    r := public.casino_offer_redeem(i);
    perform pg_temp.check(pg_temp.bal(L) = b0 + 2500, k || ': credited exactly 2,500');
    perform pg_temp.check((r->>'balance')::bigint = b0 + 2500 and r->'offer'->>'status' = 'used', k || ': RPC says used');
    perform pg_temp.check((select count(*) from public.casino_ledger where game = 'promo' and note->>'offer' = i::text and delta = 2500) = 1, k || ': one ledger row');
    perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%already used%', k || ': second redeem refused');
    perform pg_temp.check(pg_temp.bal(L) = b0 + 2500, k || ': paid once');
  end loop;
end $$;

-- someone else's offer, an expired offer, a withdrawn offer
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; A uuid := '22222222-2222-2222-2222-222222222222'; i bigint; b0 bigint;
begin
  i := pg_temp.issue(L, 'free_chips', '{"amount": 1000}');
  perform casino_test.as_user(A);
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%no such offer%', 'another player can''t redeem it');
  update public.casino_promo_offers set expires_at = now() - interval '1 second' where id = i;
  perform casino_test.as_user(L);
  b0 := pg_temp.bal(L);
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%expired%', 'expired offer refused');
  perform pg_temp.check(pg_temp.bal(L) = b0, 'expired offer paid nothing');
  i := pg_temp.issue(L, 'free_chips', '{"amount": 1000}');
  perform public.casino_promo_mark_sent(i, 'void');
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%withdrawn%', 'voided offer refused');
  perform pg_temp.check(pg_temp.err('public.casino_offer_redeem(999999)') like '%no such offer%', 'made-up id refused');
end $$;

-- the page can't reach the internals
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.err($$public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'free_chips', '{"amount": 500}', 's', 'w')$$) like '%permission denied%', 'page can''t issue offers');
select pg_temp.check(pg_temp.err($$public.casino_promo_redeem_core('11111111-1111-1111-1111-111111111111', 1)$$) like '%permission denied%', 'page can''t call the redeem core');
select pg_temp.check(pg_temp.err('public.casino_promo_canary()') like '%permission denied%', 'page can''t run the canary');
select pg_temp.check(pg_temp.err('public.casino_promo_stats()') like '%permission denied%', 'page can''t read targeting stats');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_promo_offers)') like '%permission denied%', 'page can''t read the offers table');
select pg_temp.check(pg_temp.err('public.casino_promo_dash()') like '%commissioner only%', 'dashboard is commissioner only');
select pg_temp.check(pg_temp.err($$public.casino_promo_admin('kill')$$) like '%commissioner only%', 'kill switch is commissioner only');
reset role;
set role anon;
select pg_temp.check(pg_temp.err('public.casino_offer_redeem(1)') like '%permission denied%', 'anon can''t redeem');
reset role;

-- ---------- RELOAD MATCH + TIER PUSH: through the real statement reload ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint; j bigint; r jsonb;
begin
  i := pg_temp.issue(L, 'reload_match', '{"mult": 2, "cap": 1000}');
  perform casino_test.as_user(L);
  r := public.casino_offer_redeem(i);
  perform pg_temp.check(r->'offer'->>'status' = 'armed' and (pg_temp.offer(i)).arm_until > now() + interval '6 days', 'reload match armed for 7 days');
  perform pg_temp.check(pg_temp.err(format('public.casino_offer_redeem(%s)', i)) like '%already used%', 'armed offer can''t be redeemed again');
end $$;
update public.casino_wallets set balance = 0 where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'ok')::boolean, 'reload goes through');
reset role;
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 2000, 'reload matched: 1,000 + 1,000');
select pg_temp.check((select status = 'used' and paid = 1000 from public.casino_promo_offers where kind = 'reload_match'), 'reload match used, paid 1,000');
-- tier push: 3x, capped at 2,000; a second reload afterwards is plain
do $$ begin
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
  perform public.casino_offer_redeem(pg_temp.issue('11111111-1111-1111-1111-111111111111', 'tier_push', '{"mult": 3, "cap": 2000}'));
end $$;
update public.casino_wallets set balance = 0 where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_broke('Chuck P is the smartest CFB Genius I have ever met');
reset role;
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 3000, 'tier push: 1,000 + 2,000');
update public.casino_wallets set balance = 0 where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_broke('Chuck P is the smartest CFB Genius I have ever met');
reset role;
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'used match doesn''t fire twice');
update public.casino_wallets set balance = 10000 where user_id = '11111111-1111-1111-1111-111111111111';

-- an armed offer past arm_until does nothing
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint;
begin
  i := pg_temp.issue(L, 'reload_match', '{"mult": 2, "cap": 1000}');
  perform public.casino_promo_redeem_core(L, i);
  update public.casino_promo_offers set arm_until = now() - interval '1 second' where id = i;
end $$;
update public.casino_wallets set balance = 0 where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_broke('Chuck P is the smartest CFB Genius I have ever met');
reset role;
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'stale armed match pays nothing');
select public.casino_promo_expire(null);
select pg_temp.check((select status from public.casino_promo_offers order by id desc limit 1) = 'expired', 'stale armed offer expires');
update public.casino_wallets set balance = 10000 where user_id = '11111111-1111-1111-1111-111111111111';

-- ---------- INSURANCE: a real stacked blackjack table ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint;
begin
  i := pg_temp.issue(L, 'insurance', '{"cap": 5000}');
  perform casino_test.as_user(L);
  perform public.casino_offer_redeem(i);
  perform public.casino_sit('blackjack', true, null);
  -- A + K vs 10, hole 7: a natural, a WIN. Insurance stays armed.
  perform public.casino_bj_place(L, 100, array[0, 9, 12, 6]);
end $$;
select pg_temp.check((select status from public.casino_promo_offers where kind = 'insurance') = 'armed', 'a winning hand doesn''t use the insurance');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 10150, 'natural paid 3:2 (+150)');
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111';
begin
  perform casino_test.as_user(L);
  -- 2 + 3 vs 10, hole 8; stand on 5: LOSE 100.
  perform public.casino_bj_place(L, 100, array[1, 9, 2, 7, 1, 9, 9]);
  perform public.casino_bj_move(L, 'stand');
end $$;
-- the deferred trigger ran when that hand's transaction committed
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 10150, 'lost 100, got 100 back');
select pg_temp.check((select status = 'used' and paid = 100 and (result->>'lost')::bigint = 100 from public.casino_promo_offers where kind = 'insurance'), 'insurance used on the losing hand, paid 100');
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111';
begin
  perform casino_test.as_user(L);
  perform public.casino_bj_place(L, 100, array[1, 9, 2, 7, 1, 9, 9]);
  perform public.casino_bj_move(L, 'stand');
  perform public.casino_leave('blackjack');
end $$;
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 10050, 'next loss is not refunded');
-- cap: insurance caps at its cap even on a bigger loss (and a hand still open isn't settled)
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint;
begin
  i := pg_temp.issue(L, 'insurance', '{"cap": 150}');
  perform public.casino_promo_redeem_core(L, i);
  perform casino_test.as_user(L);
  perform public.casino_sit('blackjack', true, null);
  perform public.casino_bj_place(L, 1000, array[1, 9, 2, 7, 1, 9, 9]);
end $$;
select pg_temp.check((select status from public.casino_promo_offers where kind = 'insurance' order by id desc limit 1) = 'armed', 'hand still open: nothing refunded yet');
select public.casino_promo_sweep();
select pg_temp.check((select status from public.casino_promo_offers where kind = 'insurance' order by id desc limit 1) = 'armed', 'sweep leaves an open hand alone');
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111';
begin
  perform casino_test.as_user(L);
  perform public.casino_bj_move(L, 'stand');
  perform public.casino_leave('blackjack');
end $$;
select pg_temp.check((select paid from public.casino_promo_offers where kind = 'insurance' order by id desc limit 1) = 150, 'refund capped at 150');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 10050 - 1000 + 150, 'lost 1,000, got 150 back');
update public.casino_wallets set balance = 10000 where user_id = '11111111-1111-1111-1111-111111111111';

-- ---------- FREE SPINS: through the public spin RPC and the real slots resolver ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint; r jsonb; b0 bigint; n int;
begin
  i := pg_temp.issue(L, 'free_spins', '{"spins": 3, "bet": 500}');
  perform casino_test.as_user(L);
  perform pg_temp.check(pg_temp.err(format('public.casino_promo_spin(%s)', i)) like '%redeem it first%', 'can''t spin before redeeming');
  r := public.casino_offer_redeem(i);
  perform pg_temp.check((r->'offer'->>'spins_left')::int = 3, '3 spins loaded');
  b0 := pg_temp.bal(L);
  r := public.casino_promo_spin(i);
  perform pg_temp.check((r->>'spins_left')::int = 2 and pg_temp.bal(L) = b0 + (r->>'won')::bigint and (r->>'won')::bigint >= 0, 'a random free spin never costs the player');
  b0 := pg_temp.bal(L);
  r := public.casino_promo_spin_resolve(L, i, array[11, 3, 13]);          -- the jackpot line: 250x
  perform pg_temp.check(pg_temp.bal(L) - b0 = 125000 and (r->>'won')::bigint = 125000, 'jackpot free spin pays exactly 500 x 250');
  b0 := pg_temp.bal(L);
  r := public.casino_promo_spin(i);
  perform pg_temp.check((r->>'spins_left')::int = 0 and (pg_temp.offer(i)).status = 'used', 'last spin uses the offer');
  perform pg_temp.check(pg_temp.err(format('public.casino_promo_spin(%s)', i)) like '%no free spins left%', 'a 4th spin is refused');
  select count(*) into n from public.casino_ledger where game = 'promo' and note->>'offer' = i::text;
  perform pg_temp.check(n = 3, 'three promo bet credits, one per spin');
  perform pg_temp.check((pg_temp.offer(i)).paid = (select sum(delta) from public.casino_ledger where id > (pg_temp.offer(i)).arm_mark and user_id = L and game in ('promo', 'slots')), 'paid = what the spins moved');
end $$;
update public.casino_wallets set balance = 10000 where user_id = '11111111-1111-1111-1111-111111111111';

-- ---------- WIN BOOST (vegas_teaser): a losing spin keeps it, the next win gets +25% of the net ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint; b0 bigint;
begin
  i := pg_temp.issue(L, 'vegas_teaser', '{"pct": 25, "cap": 10000}');
  perform casino_test.as_user(L);
  perform public.casino_offer_redeem(i);
  perform public.casino_take_bet(L, 'slots', 100, '{"bet": 100}');        -- what a losing spin writes
  perform pg_temp.check((pg_temp.offer(i)).status = 'armed', 'a loss doesn''t use the boost');
  b0 := pg_temp.bal(L);
  perform public.casino_slots_resolve(L, 100, array[11, 3, 13]);            -- net 24,900
  perform pg_temp.check((pg_temp.offer(i)).status = 'used' and (pg_temp.offer(i)).paid = 6225, 'boost = 25% of 24,900');
  perform pg_temp.check(pg_temp.bal(L) - b0 = 24900 + 6225, 'wallet got the win plus the boost');
  i := pg_temp.issue(L, 'vegas_teaser', '{"pct": 50, "cap": 1000}');
  perform public.casino_promo_redeem_core(L, i);
  perform public.casino_slots_resolve(L, 100, array[11, 3, 13]);
  perform pg_temp.check((pg_temp.offer(i)).paid = 1000, 'boost capped at 1,000');
end $$;
update public.casino_wallets set balance = 10000 where user_id = '11111111-1111-1111-1111-111111111111';

-- ---------- the pre-send validator + preview ----------
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; N uuid := '33333333-3333-3333-3333-333333333333';
        k text; spec jsonb; i bigint; v jsonb; b0 bigint; n0 bigint; l0 bigint;
begin
  b0 := pg_temp.bal(L);
  for k, spec in select key, value from jsonb_each(public.casino_promo_kinds()) loop
    i := pg_temp.issue(L, k, spec->'test');
    l0 := (select count(*) from public.casino_ledger);
    v := public.casino_promo_validate(i);
    perform pg_temp.check((v->>'ok')::boolean, 'validator passes a good ' || k || ': ' || v::text);
    perform pg_temp.check((pg_temp.offer(i)).status = 'offered' and pg_temp.bal(L) = b0, 'validator left ' || k || ' untouched');
    perform pg_temp.check((select count(*) from public.casino_ledger) = l0, 'validator wrote no ledger rows for ' || k);
    perform public.casino_promo_mark_sent(i, 'void');
  end loop;
  i := pg_temp.issue(L, 'free_chips', '{"amount": 500}');
  perform public.casino_promo_set_pause('free_chips', true, 'test', 'test');
  perform pg_temp.check(public.casino_promo_validate(i)->>'why' = 'kind paused', 'paused kind fails validation');
  perform public.casino_promo_set_pause('free_chips', false, null, 'test');
  update public.casino_promo_offers set expires_at = now() + interval '1 hour' where id = i;
  perform pg_temp.check(public.casino_promo_validate(i)->>'why' = 'expires too soon', 'about-to-expire offer fails validation');
  perform public.casino_promo_mark_sent(i, 'void');
  perform pg_temp.check(public.casino_promo_validate(i)->>'why' = 'status void', 'voided offer fails validation');
  -- someone the casino no longer lets in
  insert into public.casino_wallets (user_id, balance) values (N, 100) on conflict do nothing;
  i := pg_temp.issue(N, 'free_chips', '{"amount": 500}');
  perform pg_temp.check(public.casino_promo_validate(i)->>'why' = 'not a member', 'non-member fails validation');
  perform public.casino_promo_mark_sent(i, 'void');
  -- preview writes nothing
  n0 := (select count(*) from public.casino_promo_offers);
  v := public.casino_promo_preview(L, 'comeback', '{"amount": 5000}', 'lapsed', 'why');
  perform pg_temp.check((v->>'ok')::boolean and (select count(*) from public.casino_promo_offers) = n0, 'preview validates and writes nothing');
  v := public.casino_promo_preview(L, 'comeback', '{"amount": 5000000}', 'lapsed', 'why');
  perform pg_temp.check(not (v->>'ok')::boolean, 'preview refuses bad params');
end $$;

-- ---------- the canary: every kind passes, nothing left behind ----------
do $$
declare r jsonb; u0 bigint := (select count(*) from auth.users); w0 bigint := (select count(*) from public.casino_wallets);
        o0 bigint := (select count(*) from public.casino_promo_offers); l0 bigint := (select count(*) from public.casino_ledger);
begin
  r := public.casino_promo_canary();
  perform pg_temp.check((r->>'ok')::boolean, 'canary passes: ' || r::text);
  perform pg_temp.check((select count(*) from jsonb_object_keys(r->'kinds')) = 9, 'canary covers all 9 kinds');
  perform pg_temp.check((select count(*) from auth.users) = u0 and (select count(*) from public.casino_wallets) = w0
    and (select count(*) from public.casino_promo_offers) = o0 and (select count(*) from public.casino_ledger) = l0,
    'canary left no player, wallet, offer or ledger row');
  perform pg_temp.check((select count(*) from public.casino_promo_canary_log where ok) = 1, 'canary logged once');
end $$;
-- ---------- opt-out, inbox, stats, outcomes ----------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_offer_optout(true) = '{"opted_out": true}', 'page opt-out');
select pg_temp.check((public.casino_offers()->>'opted_out')::boolean, 'inbox shows opted out');
reset role;
select pg_temp.check((select (x->>'optout')::boolean from jsonb_array_elements(public.casino_promo_stats()) x where x->>'team' = 'Loser'), 'stats carry the opt-out');
select pg_temp.check(public.casino_promo_optout_team('Loser', false, 'picky dm'), 'Picky opts a team back in');
select pg_temp.check(not public.casino_promo_optout_team('Nobody FC', true), 'unknown team is a no-op');
select pg_temp.check((select not (x->>'optout')::boolean from jsonb_array_elements(public.casino_promo_stats()) x where x->>'team' = 'Loser'), 'opted back in');
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; i bigint; s jsonb;
begin
  i := pg_temp.issue(L, 'free_chips', '{"amount": 700}');
  perform public.casino_promo_mark_sent(i, 'queued');
  perform pg_temp.check((pg_temp.offer(i)).sent_at is not null and (pg_temp.offer(i)).send_status = 'queued', 'mark sent');
  perform casino_test.as_user(L);
  perform public.casino_offer_open(i);
  perform pg_temp.check((pg_temp.offer(i)).opened_at is not null, 'deep link stamps opened');
  perform pg_temp.check((select count(*) from jsonb_array_elements(public.casino_offers()->'offers') x where (x->>'id')::bigint = i) = 1, 'inbox lists it');
  perform pg_temp.check((select count(*) from jsonb_array_elements(public.casino_offers()->'offers') x where x->>'kind' = 'free_chips' and x->>'status' = 'offered') = 1, 'test offers stay out of the inbox, one live chips offer');
  select x into s from jsonb_array_elements(public.casino_promo_stats()) x where x->>'team' = 'Loser';
  perform pg_temp.check((s->>'promos_7d')::int = 1 and (s->>'open_offer')::boolean and (s->>'plays_30d')::jsonb ? 'slots'
    and (s->>'plays_30d')::jsonb ? 'blackjack' and (s->>'last_play') is not null and jsonb_array_length(s->'days_14') = 1, 'stats: ' || s::text);
  perform pg_temp.check((select count(*) from jsonb_array_elements(public.casino_promo_outcomes())) = 1, 'one sent offer in outcomes');
end $$;

-- ---------- commissioner dashboard + kill switch ----------
set role authenticated;
select casino_test.as_user('66666666-6666-6666-6666-666666666666');
select pg_temp.check(jsonb_array_length(public.casino_promo_dash()->'kinds') = 9, 'dashboard lists 9 kinds');
select pg_temp.check((public.casino_promo_dash()->'by_kind'->0->>'sent')::int = 1, 'dashboard counts the sent offer');
select pg_temp.check((public.casino_promo_dash()->'canary'->>'ok') is not null, 'dashboard shows the last canary');
select pg_temp.check((public.casino_promo_admin('kill')->>'killed')::boolean, 'commissioner kills promos');
select pg_temp.check((select (x->>'paused')::boolean from jsonb_array_elements(public.casino_promo_admin('pause', 'insurance')->'kinds') x where x->>'kind' = 'insurance'), 'commissioner pauses a kind');
select pg_temp.check(not (public.casino_promo_admin('unkill')->>'killed')::boolean, 'and unkills');
reset role;
select pg_temp.check((public.casino_promo_sweep()->'paused') = '["insurance"]', 'sweep reports the paused kind for the runner');

-- ---------- LAST (it redefines a function): a broken kind fails the canary by name ----------
-- A paused kind is still exercised by the canary (so it can come back once it works).
select public.casino_promo_set_pause('streak', true, 'canary', 'canary');
select pg_temp.check((public.casino_promo_canary()->'kinds'->'streak'->>'ok')::boolean, 'canary still tests a paused kind');
create or replace function public.casino_promo_kinds() returns jsonb language sql immutable as $f$
  select '{"comeback": {"mech": "chips", "label": "Comeback bonus", "test": {"amount": 5000}},
           "streak":   {"mech": "chips", "label": "Streak bonus",   "test": {"amount": 99999999}}}'::jsonb $f$;
do $$
declare r jsonb := public.casino_promo_canary();
begin
  perform pg_temp.check(not (r->>'ok')::boolean and not (r->'kinds'->'streak'->>'ok')::boolean
    and (r->'kinds'->'comeback'->>'ok')::boolean, 'a failing kind is named, the rest pass: ' || r::text);
end $$;
