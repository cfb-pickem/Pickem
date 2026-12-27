-- Margin Call (20261229002000). Run: tools/casino/run.sh margin
--   1. off = nothing; on = only a run that reached 10,000,000 (exactly is enough), at true zero (no seat, ticket, open round or ask riding)
--   2. win and blackjack make it exactly 10,000,000, however rich they were; a push deals again; a loss leaves 0
--   3. a loss: every refill is 5,000 from then on, typed, tapped or the club's; the club's own reload waits for the answer
--   4. no thanks: the usual 1,000, and the hand is gone
--   5. one a run: repeated calls, old step numbers, a win doesn't earn the next one, getting ahead of 10M by playing does
--   6. a refill in the middle is refused; the hidden card and the shoe never leave the server; grants; the house's card; Punishment counts them
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.as(u uuid, call text) returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform casino_test.as_user(u); set local role authenticated;
  execute 'select to_jsonb(' || call || ')' into r; reset role; return coalesce(r, 'null');
exception when others then reset role; raise; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.climb(u uuid, n bigint) returns void language plpgsql as $$   -- up to n and all the way down
begin perform public.casino_apply(u, 'slots', n - pg_temp.bal(u), '{"bet": 1}'); perform public.casino_vip_sync(u); perform public.casino_apply(u, 'slots', -n, '{"bet": 1}'); end $$;
create or replace function pg_temp.offer(u uuid) returns bigint language sql as $$ select (pg_temp.as(u, 'public.casino_margin_state()')->>'offer')::bigint $$;
create or replace function pg_temp.hand(u uuid) returns jsonb language sql as $$ select pg_temp.as(u, 'public.casino_margin_state()')->'hand' $$;
create or replace function pg_temp.broke(u uuid) returns jsonb language sql as $$ select pg_temp.as(u, format('public.casino_broke(%L)', public.casino_reload_phrase())) $$;
-- a shoe: burn nothing, player, dealer up, player, dealer hole, then draws. Ranks 0 = ace .. 12 = king.

do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; B uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; r2 jsonb; i int; n int; house bigint;
begin
  perform pg_temp.as(x, 'public.casino_enter()') from unnest(array[A, B]) x;
  -- 1
  perform pg_temp.climb(A, 12000000);
  perform pg_temp.check(pg_temp.as(A, 'public.casino_margin_state()') = 'null' and pg_temp.as(A, 'public.casino_margin_deal()') = 'null', '1: off');
  update public.casino_extras_cfg set enabled = true where part = 'margin';
  perform pg_temp.check(pg_temp.offer(A) = 10000000, '1: on, the run they are on counts: ' || pg_temp.as(A, 'public.casino_margin_state()')::text);
  perform pg_temp.check((pg_temp.as(A, 'public.casino_status()')->'diamond'->'margin'->>'offer')::bigint = 10000000 and (pg_temp.as(A, 'public.casino_margin_state()')->>'odds')::int = 47, '1: the status says so, odds with it');
  perform pg_temp.climb(B, 9999999);
  perform pg_temp.check(pg_temp.offer(B) is null and pg_temp.as(B, 'public.casino_margin_deal()') = 'null', '1: 9,999,999 is not ten million');
  perform pg_temp.check(not exists (select 1 from public.casino_margin), '1: and nothing was written');
  perform pg_temp.climb(B, 10000000);
  perform pg_temp.check(pg_temp.offer(B) = 10000000, '1: exactly ten million is');
  insert into public.casino_rounds (user_id, game, bet, status, state) values (B, 'craps', 500, 'open', '{}');
  perform pg_temp.check(pg_temp.offer(B) is null and pg_temp.as(B, 'public.casino_margin_deal()') = 'null', '1: chips riding: not broke');
  delete from public.casino_rounds where user_id = B;
  perform public.casino_apply(B, 'promo', 5, null);
  perform pg_temp.check(pg_temp.offer(B) is null, '1: five chips: not broke');
  perform public.casino_apply(B, 'slots', -5, null);
  perform pg_temp.check(pg_temp.offer(B) = 10000000, '1: broke again on the same run: still there');
  perform public.casino_apply(B, 'slots', 500000, null);
  perform public.casino_apply(B, 'tax', -500000, null);
  perform pg_temp.check(pg_temp.offer(B) is null and not public.casino_margin_waits(B) and not public.casino_bailout_offer(B), '1: a tax is not going broke');
  perform public.casino_apply(B, 'promo', 5, null);
  perform public.casino_apply(B, 'slots', -5, null);
  perform pg_temp.check(pg_temp.offer(B) = 10000000, '1: lost at a table after that: it is');

  -- 2: hit to a win. A: 10 + 3, dealer 9 up / 10 under; hit 7 = 20 beats 19
  perform pg_temp.check((select pg_temp.as(A, 'public.casino_margin_state()')->'hand') is null, 'no hand yet');
  r := public.casino_margin_start(A, array[9, 8, 2, 11, 6, 4, 4, 4]);
  perform pg_temp.check(r->'hand'->>'status' = 'playing' and r->'hand'->'me' = '[9, 2]' and r->'hand'->'dealer' = '[8]' and r->'hand'->>'back' = '10000000'
    and r::text not like '%deck%' and not r ? 'offer', '6: the hand, one dealer card, no shoe: ' || r::text);
  r2 := pg_temp.as(A, 'public.casino_margin_deal()');
  perform pg_temp.check(r2->'hand' = r->'hand' and (select count(*) from public.casino_margin where user_id = A) = 1, '5: a second tab dealing gets the same hand');
  perform pg_temp.check(pg_temp.broke(A)->>'reason' = 'open_hand' and pg_temp.bal(A) = 0, '6: no refill in the middle of it');
  r := pg_temp.as(A, $q$public.casino_margin_act('hit', 0)$q$);
  perform pg_temp.check(r->'hand'->'me' = '[9, 2, 6]' and r->'hand'->>'status' = 'playing', '2: 20: ' || r::text);
  r2 := pg_temp.as(A, $q$public.casino_margin_act('hit', 0)$q$);
  perform pg_temp.check(r2 = r, '5: the same tap twice draws one card');
  r := pg_temp.as(A, $q$public.casino_margin_act('stand', 1)$q$);
  perform pg_temp.check(r->'hand'->>'status' = 'won' and pg_temp.bal(A) = 10000000 and r->'hand'->'dealer' = '[8, 11]', '2: won, back to ten million, not twelve: ' || r::text);
  perform pg_temp.as(A, $q$public.casino_margin_act('stand', 1)$q$); perform pg_temp.as(A, 'public.casino_margin_deal()');
  perform pg_temp.check(pg_temp.bal(A) = 10000000 and (select count(*) = 1 from public.casino_ledger where user_id = A and game = 'margin'), '5: paid once');
  perform pg_temp.check(pg_temp.hand(A)->>'status' = 'won', '5: a dropped connection still sees how it ended');
  perform pg_temp.as(A, 'public.casino_margin_seen()');
  perform pg_temp.check(pg_temp.as(A, 'public.casino_margin_state()') = 'null', 'seen');
  -- being put back at ten million isn't a climb: not by itself, not by a push, not with a chest on top
  perform public.casino_vip_sync(A);
  perform public.casino_apply(A, 'blackjack', -500000, '{"bet": 1}'); perform public.casino_vip_sync(A);
  perform public.casino_apply(A, 'blackjack', 500000, '{"bet": 1}'); perform public.casino_vip_sync(A);
  perform public.casino_apply(A, 'daily', 5000, null); perform public.casino_vip_sync(A);
  perform pg_temp.check((select not ten and after is not null from public.casino_runs where user_id = A), '5: at ten million again by the win alone');
  perform public.casino_apply(A, 'slots', -pg_temp.bal(A), '{"bet": 1}');
  perform pg_temp.check(pg_temp.offer(A) is null and pg_temp.as(A, 'public.casino_margin_deal()') = 'null', '5: broke again after the win: no second hand');
  r := pg_temp.broke(A);
  perform pg_temp.check((r->>'ok')::boolean and pg_temp.bal(A) = 1000, '3: a winner''s refill stays 1,000');
  perform pg_temp.climb(A, 5000000);
  perform pg_temp.check(pg_temp.offer(A) is null, '5: a new run, but five million isn''t ten');
  perform pg_temp.climb(A, 30000000);
  perform pg_temp.check(pg_temp.offer(A) = 10000000, '5: a new climb earns another');
  -- push, push, then blackjack: 10+10 v 10+10; then two naturals; then ace + king v 5
  r := public.casino_margin_start(A, array[9, 10, 11, 12,  0, 13, 12, 11,  0, 4, 12, 5]);
  perform pg_temp.check(r->'hand'->>'status' = 'playing', '2: 20 against a ten');
  r := pg_temp.as(A, $q$public.casino_margin_act('stand', 0)$q$);
  perform pg_temp.check(r->'hand'->>'status' = 'won' and jsonb_array_length(r->'hand'->'pushes') = 2 and pg_temp.bal(A) = 10000000, '2: two pushes, then a natural: ' || r::text);
  -- a million won at the tables is a climb
  perform public.casino_apply(A, 'blackjack', -100000, '{"bet": 1}'); perform public.casino_vip_sync(A); perform public.casino_apply(A, 'blackjack', 200000, '{"bet": 1}'); perform public.casino_vip_sync(A);
  perform pg_temp.check((select not ten and after is not null from public.casino_runs where user_id = A), '5: a hundred thousand past it is not a climb');
  perform public.casino_apply(A, 'holdem', 1500000, '{"bet": 1}'); perform public.casino_vip_sync(A);
  perform pg_temp.check((select not ten from public.casino_runs where user_id = A), '5: nor is a friend''s stack at hold''em');
  perform public.casino_apply(A, 'blackjack', 900000, '{"bet": 1}'); perform public.casino_vip_sync(A);
  perform pg_temp.check((select ten and after is null from public.casino_runs where user_id = A), '5: ahead of it by playing: earned again');
  update public.casino_runs set ten = false, after = 0 where user_id = A;

  -- 3 and 4: B, in a Players Club, so the club's reload has to wait
  insert into public.casino_vip (user_id, club_at) values (B, now()) on conflict (user_id) do update set club_at = now();
  perform public.casino_vip_sync(B);
  perform pg_temp.check(pg_temp.bal(B) = 0 and pg_temp.offer(B) = 10000000, '3: the club waits for the answer');
  r := pg_temp.as(B, 'public.casino_margin_pass()');
  perform pg_temp.check(pg_temp.bal(B) = 1000 and r = 'null' and pg_temp.offer(B) is null, '4: no thanks: 1,000 and gone');
  perform pg_temp.as(B, 'public.casino_margin_deal()');
  perform pg_temp.check((select count(*) = 1 and min(status) = 'passed' from public.casino_margin where user_id = B), '4: no going back');
  perform pg_temp.climb(B, 11000000);
  perform public.casino_vip_sync(B);
  perform pg_temp.check(pg_temp.bal(B) = 0, '3: waiting again');
  -- 10 + 6 v 10 + 9, hits a king: over
  r := public.casino_margin_start(B, array[9, 10, 5, 8, 12]);
  perform public.casino_vip_sync(B);
  perform pg_temp.check(pg_temp.bal(B) = 0, '3: and all through the hand');
  r := pg_temp.as(B, $q$public.casino_margin_act('hit', 0)$q$);
  perform pg_temp.check(r->'hand'->>'status' = 'lost' and (r->>'refill')::int = 5000 and pg_temp.bal(B) = 5000, '3: bust: the club''s reload is 5,000 now: ' || r::text);
  perform pg_temp.check((select paid = 0 from public.casino_margin where user_id = B and status = 'lost') and not exists (select 1 from public.casino_ledger where user_id = B and game = 'margin'), '2: a loss takes and gives nothing');
  perform pg_temp.as(B, 'public.casino_margin_seen()');
  for i in 1 .. 2 loop
    perform public.casino_apply(B, 'slots', -pg_temp.bal(B), '{"bet": 1}'); perform public.casino_vip_sync(B);
    perform pg_temp.check(pg_temp.bal(B) = 5000, '3: and the one after that');
  end loop;
  update public.casino_vip set club_at = null, evil_club_at = null where user_id = B;
  perform public.casino_apply(B, 'slots', -5000, '{"bet": 1}');
  update public.casino_extras_cfg set enabled = false where part = 'margin';
  r := pg_temp.broke(B);
  perform pg_temp.check((r->>'ok')::boolean and pg_temp.bal(B) = 5000 and (r->'diamond'->'margin'->>'refill')::int = 5000, '3: typed too, switch off or not: ' || (r - 'diamond')::text);
  update public.casino_extras_cfg set enabled = true where part = 'margin';
  perform pg_temp.check((select refills = 5 from public.casino_broke_nights where user_id = B), '6: Punishment counts them all: ' || (select refills from public.casino_broke_nights where user_id = B));
  -- dealer natural ends it at the deal; the club-less player is left at 0 with a 5,000 statement
  perform public.casino_margin_seen(); perform pg_temp.climb(B, 20000000);
  r := public.casino_margin_start(B, array[9, 0, 9, 12]);
  perform pg_temp.check(r->'hand'->>'status' = 'lost' and pg_temp.bal(B) = 0, '2: twenty loses to a dealer natural');
  perform pg_temp.check((pg_temp.broke(B)->>'balance')::int = 5000, '3: refill');
  -- an arrest's seizure ends a run
  perform pg_temp.as(A, 'public.casino_margin_seen()'); perform public.casino_apply(A, 'slots', -pg_temp.bal(A), '{"bet": 1}'); perform pg_temp.broke(A);
  perform public.casino_apply(A, 'slots', 40000000, '{"bet": 1}'); perform public.casino_vip_sync(A);
  perform pg_temp.check((select ten from public.casino_runs where user_id = A), 'earned');
  perform public.casino_apply(A, 'seizure', -pg_temp.bal(A), '{}');
  perform pg_temp.check(pg_temp.offer(A) is null and (select not ten from public.casino_runs where user_id = A), '1: seized chips don''t come back this way');
  -- in the club on chips that were riding, never in the wallet; then promo chips land in the middle of the hand
  perform pg_temp.broke(A);
  insert into public.casino_rounds (user_id, game, bet, status, state) values (A, 'craps', 9999000, 'open', '{}');
  perform public.casino_vip_sync(A); delete from public.casino_rounds where user_id = A; perform public.casino_apply(A, 'slots', -1000, '{"bet": 1}');
  perform pg_temp.check(pg_temp.offer(A) = 10000000, '1: wallet and felt together, as the door counts');
  perform public.casino_margin_start(A, array[9, 5, 11, 8, 12]);
  perform public.casino_apply(A, 'promo', 700, null);
  r := pg_temp.as(A, $q$public.casino_margin_act('stand', 0)$q$);
  perform pg_temp.check(r->'hand'->>'status' = 'won' and pg_temp.bal(A) = 10000000, '2: exactly ten million: ' || pg_temp.bal(A));
  -- 6
  select (public.casino_house()->>'net')::bigint into house;
  perform pg_temp.check(not (public.casino_house()->'by_game') ? 'margin', '6: not on the house''s card');
  perform pg_temp.check((select array_agg(p.proname::text order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'casino\_margin\_%' or p.proname like 'casino\_runs\_%' or p.proname = 'casino_refill')
    and has_function_privilege('authenticated', p.oid, 'execute')) = '{casino_margin_act,casino_margin_deal,casino_margin_pass,casino_margin_seen,casino_margin_state}', '6: grants');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.casino_margin', 'select') and not has_function_privilege('anon', 'public.casino_margin_deal()', 'execute'), '6: closed');
end $$;
-- the real shoe, a few hundred hands by a simple rule: it always ends, and it pays the mark or nothing
do $$
declare A uuid := '11111111-1111-1111-1111-111111111111'; m public.casino_margin; w int := 0; i int; g int := 0;
begin
  for i in 1 .. 400 loop
    insert into public.casino_margin (user_id, state) values (A, public.casino_bj_shoe(null, null)) returning * into m;
    perform public.casino_margin_deal_cards(m.id);
    loop
      select * into m from public.casino_margin where id = m.id;
      exit when m.status <> 'playing';
      g := g + 1; perform pg_temp.check(g < 5000, 'never ends');
      if public.casino_bj_total(public.casino_bj_ints(m.state->'me')) < 17 then
        perform casino_test.as_user(A); perform public.casino_margin_act('hit', m.step);
      else perform casino_test.as_user(A); perform public.casino_margin_act('stand', m.step); end if;
    end loop;
    w := w + (m.status = 'won')::int;
  end loop;
  perform pg_temp.check(w between 140 and 230, 'about 45 in 100 mimicking the dealer: ' || w || ' of 400');
end $$;
