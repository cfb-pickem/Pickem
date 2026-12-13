-- Claim-anytime offers (20261213180000_casino_offer_claim_anytime.sql). Run: tools/casino/run.sh claim_anytime
-- Charlie's rule (2026-12-12, again 12-13): an offer Picky sends does NOT expire on a 10-minute clock.
-- The player claims it whenever they next open the casino; the 10-minute clock starts at CLAIM, and
-- whatever isn't bet by then goes back. Covers every offer kind.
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
create or replace function pg_temp.issue(k text, p jsonb, hrs int default 72) returns bigint language sql as $$
  select public.casino_promo_issue('11111111-1111-1111-1111-111111111111', k, p, 'test-seg', 'test why', null, hrs) $$;
-- "sent 30 minutes ago": the DM went out long before the player shows up
create or replace function pg_temp.age(i bigint) returns void language sql as $$
  update public.casino_promo_offers set created_at = now() - interval '30 minutes', sent_at = now() - interval '30 minutes',
         send_status = 'delivered' where id = i $$;
create or replace function pg_temp.bet(n bigint, g text default 'slots') returns bigint language sql as $$
  select public.casino_take_bet('11111111-1111-1111-1111-111111111111', g, n, '{"what": "claim-anytime test"}') $$;
grant execute on function pg_temp.bal(uuid) to authenticated;

update public.casino_giveaway_cfg set value = 1000000000 where key in ('day_cap', 'week_cap', 'player_day_cap');
update public.casino_wallets set balance = 1000 where user_id = '11111111-1111-1111-1111-111111111111';

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
reset role;
update public.casino_wallets set balance = 1000 where user_id = '11111111-1111-1111-1111-111111111111';

-- ---------- 1. no minute-long claim window, on any path ----------
select pg_temp.issue('free_chips', '{"amount": 2500}') as g \gset
-- the old runner's move (cf24969): shorten an open offer to delivery + 10 minutes
do $$ begin
  update public.casino_promo_offers set expires_at = now() + interval '10 minutes' where id = (select max(id) from public.casino_promo_offers);
  raise exception 'FAIL: a 10-minute claim window was accepted';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  perform pg_temp.check(sqlerrm like '%claim-anytime%', 'shortening an open offer to 10 minutes refused: ' || sqlerrm);
end $$;
select pg_temp.check((pg_temp.offer(:g)).expires_at > now() + interval '71 hours', 'the offer keeps its 72 h');
-- inserting one with a short window is refused too
do $$ begin
  insert into public.casino_promo_offers (user_id, team_id, kind, mech, params, expires_at)
  values ('11111111-1111-1111-1111-111111111111', 1, 'free_chips', 'chips', '{"amount": 500}', now() + interval '10 minutes');
  raise exception 'FAIL: a 10-minute offer was inserted';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  perform pg_temp.check(sqlerrm like '%claim-anytime%', 'a 10-minute offer insert refused');
end $$;
-- deliberate "expire it now" (the canary, the sweep) still works; so do test offers
select pg_temp.issue('free_chips', '{"amount": 500}') as x \gset
update public.casino_promo_offers set expires_at = now() - interval '1 second' where id = :x;
select pg_temp.check((pg_temp.offer(:x)).expires_at < now(), 'expire-now still allowed');
select pg_temp.check(public.casino_promo_issue('11111111-1111-1111-1111-111111111111', 'free_chips', '{"amount": 500}',
                     'canary', 'canary', null, 1, 'test') is not null, 'test offers (1 h canary) unaffected');

-- ---------- 2. every chip bonus: sent, >10 minutes pass, still claimable ----------
do $$
declare k text; i bigint; v jsonb; r jsonb; b0 bigint; o public.casino_promo_offers;
begin
  foreach k in array array['free_chips', 'comeback', 'streak', 'bounce_back'] loop
    update public.casino_wallets set balance = 1000 where user_id = '11111111-1111-1111-1111-111111111111';
    i := pg_temp.issue(k, case k when 'bounce_back' then '{"amount": 20000, "loss": 80000, "wager": 20000, "wager_min": 10}'
                                  else '{"amount": 2500}' end::jsonb);
    perform pg_temp.age(i);
    perform public.casino_promo_expire(null);      -- the sweep runs: nothing to expire
    perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
    v := (select x from jsonb_array_elements(public.casino_offers()->'offers') x where (x->>'id')::bigint = i);
    perform pg_temp.check(v->>'status' = 'offered', k || ': still open 30 minutes after the DM');
    perform pg_temp.check((v->'terms') @> '{"mins": 10}', k || ': page gets the 10-minute terms: ' || coalesce(v->>'terms', 'null'));
    perform pg_temp.check(v->>'line' like '%once you accept, you''ve got 10 minutes to put all of it in play%', k || ': line says when the clock starts');
    -- ---------- 3. claim starts the 10-minute bet window ----------
    b0 := pg_temp.bal('11111111-1111-1111-1111-111111111111');
    r := public.casino_offer_redeem(i);
    o := pg_temp.offer(i);
    perform pg_temp.check(o.status = 'used' and o.paid = (o.params->>'amount')::bigint, k || ': claim pays');
    perform pg_temp.check(o.wager_need = (o.params->>'amount')::bigint
                          and o.wager_until between now() + interval '9 minutes 50 seconds' and now() + interval '10 minutes',
                          k || ': claim starts a 10-minute clock to bet all of it');
    perform pg_temp.check(r->>'message' like '%in the next 10 minutes%', k || ': claim message says so');
  end loop;
end $$;

-- ---------- 4. unbet returns ----------
update public.casino_promo_offers set wager_until = null, settled_at = now() where wager_until is not null and settled_at is null;
update public.casino_wallets set balance = 1000 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.issue('free_chips', '{"amount": 5000}') as f \gset
select pg_temp.age(:f);
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_offer_redeem(:f);
reset role;
select pg_temp.bet(2000, 'blackjack');
update public.casino_promo_offers set wager_until = now() where id = :f;   -- the buzzer
select pg_temp.check(public.casino_promo_wager_settle(null) = 1, 'run-out clock settles');
select pg_temp.check((select wagered = 2000 and clawed = 3000 and paid = 2000 from public.casino_promo_offers where id = :f),
                     'bet 2,000 of 5,000: 3,000 goes back');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'wallet 6,000 - 2,000 bet - 3,000 back = 1,000');

-- ---------- 5. no chips to bet = no clock; still claim-anytime ----------
do $$
declare k text; i bigint; o public.casino_promo_offers;
begin
  foreach k in array array['reload_match', 'insurance', 'free_spins', 'vegas_teaser'] loop
    i := pg_temp.issue(k, (public.casino_promo_kinds()->k->'test'));
    perform pg_temp.age(i);
    perform casino_test.as_user('11111111-1111-1111-1111-111111111111');
    perform pg_temp.check((select x->'terms' = 'null'::jsonb from jsonb_array_elements(public.casino_offers()->'offers') x
                            where (x->>'id')::bigint = i), k || ': no bet clock');
    perform public.casino_offer_redeem(i);
    o := pg_temp.offer(i);
    perform pg_temp.check(o.status = 'armed' and o.wager_until is null and o.arm_until > now() + interval '6 days', k || ': arms for 7 days');
  end loop;
end $$;
select public.casino_promo_issue_apology('11111111-1111-1111-1111-111111111111', 50000, false, 'test apology') as ap \gset
select pg_temp.check(public.casino_promo_wager_terms(pg_temp.offer(:ap)) is null, 'apology top-up: no clock');

-- ---------- 6. a reopened offer (expired under the old rule, never claimed) ----------
select pg_temp.issue('bounce_back', '{"amount": 20000, "loss": 80000, "minutes": 10}') as old \gset
update public.casino_promo_offers set expires_at = now() - interval '1 minute' where id = :old;
select public.casino_promo_expire(null);
select pg_temp.check((pg_temp.offer(:old)).status = 'expired', 'old-rule offer expired');
update public.casino_promo_offers
   set status = 'offered', expires_at = now() + interval '30 days',
       params = (params - 'minutes') || '{"wager": 20000, "wager_min": 10, "until_visit": true, "pop": true}'
 where id = :old;
update public.casino_wallets set balance = 1000 where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((select (x->>'pop')::boolean and x->>'status' = 'offered' from jsonb_array_elements(public.casino_offers()->'offers') x
                       where (x->>'id')::bigint = :old), 'reopened: pops up on the next visit');
select pg_temp.check((public.casino_offer_redeem(:old)->>'balance')::bigint = 21000, 'reopened: claim pays 20,000');
reset role;
select pg_temp.check((select wager_need = 20000 and wager_until > now() + interval '9 minutes' from public.casino_promo_offers where id = :old),
                     'reopened: 10 minutes to bet from the claim');

select 'claim anytime: passed';
