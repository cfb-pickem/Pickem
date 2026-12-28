-- Locked in Evil Picky's Casino for a while (20261231140000_casino_evil_lock.sql). Run: tools/casino/run.sh evil_lock
-- Every statement commits on its own, so the deferred VIP sync runs between them the way it does after a real bet.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.set_bal(u uuid, b bigint) returns void language sql as $$
  select public.casino_apply(u, 'test', b - balance, null) from public.casino_wallets where user_id = u and balance <> b $$;
create or replace function pg_temp.d() returns jsonb language sql as $$ select public.casino_status()->'diamond' $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute 'select ' || q; return null; exception when others then return sqlerrm; end $$;
\set A '''22222222-2222-2222-2222-222222222222'''
\set B '''44444444-4444-4444-4444-444444444444'''
\set C '''a0000000-0000-0000-0000-000000000007'''
select casino_test.as_user(:B), public.casino_enter(), pg_temp.set_bal(:B, 400000);
select public.casino_vip_accept();
select casino_test.as_user(:C), public.casino_enter(), pg_temp.set_bal(:C, 90000);
select casino_test.as_user(:A), public.casino_enter(), pg_temp.set_bal(:A, 400000);
select public.casino_vip_accept();
select pg_temp.check(pg_temp.d() @> '{"room": "vegas", "min_bet": 5000}' and not pg_temp.d()->'vip' ? 'lock', 'in Las Vegas, no lock');

-- Mid-hand: it waits.
select public.casino_sit('blackjack', true);
select pg_temp.check((select count(*) from public.casino_seats where user_id = :A and left_at is null) = 1, 'seated');
update public.casino_seats set riding = 5000 where user_id = :A and left_at is null;
select pg_temp.check(pg_temp.err(format('public.casino_evil_lock(%L, %L, 24, %L, %L, true)', 'k', :A, 'why', 'say')) like '%mid-hand%', 'a hand in play comes first');
select pg_temp.check(public.casino_evil_locked(:A) is null, 'and nothing happened');
update public.casino_seats set riding = 0 where user_id = :A and left_at is null;

create temp table t0 as select pg_temp.bal(:A) b, (select count(*) from public.casino_ledger where user_id = :A) n;
create temp table badge0 as select public.casino_badges() j;
select public.casino_evil_lock('k', :A, 24, 'why line', 'the sentence', true);
select pg_temp.check((select until - locked_at = interval '24 hours' from public.casino_evil_locks where key = 'k'), '24 hours exactly');
create temp table l0 as select until from public.casino_evil_locks where key = 'k';
select public.casino_evil_lock('k', :A, 24, 'why line', 'the sentence', true);
select pg_temp.check((select count(*) = 1 and min(until) = (select until from l0) from public.casino_evil_locks), 'again changes nothing, the clock doesn''t start over');
select pg_temp.check(pg_temp.bal(:A) = (select b from t0) and (select count(*) from public.casino_ledger where user_id = :A) = (select n from t0), 'no chips moved');
select pg_temp.check((select j from badge0) = public.casino_badges(), 'no new badge for anybody to see');
select pg_temp.check((select count(*) from public.casino_seats where user_id = :A and left_at is null) = 0, 'up from the old room''s table');

-- What he sees.
select pg_temp.check(pg_temp.d() @> '{"room": "evil", "room_pct": -2, "min_bet": 5000, "high_ok": false}', 'Evil Picky''s room: ' || pg_temp.d()::text);
select pg_temp.check(pg_temp.d()->'vip' @> '{"status": "evil", "evil_club": false, "tenm": false, "lock": {"why": "why line", "say": "the sentence", "seen": false}}', 'the card');
select pg_temp.check((pg_temp.d()->'vip'->'lock'->>'left_s')::int between 86300 and 86400, 'with the time left');
select public.casino_vip_seen(0);
select pg_temp.check((pg_temp.d()->'vip'->'lock'->>'seen')::boolean, 'seen once');

-- No way out, at any balance.
create or replace function pg_temp.stuck(u uuid, what text) returns void language plpgsql as $$
declare r text; begin
  foreach r in array array['main', 'high', 'vegas', 'tenm', 'club100'] loop
    perform pg_temp.check(pg_temp.err(format('public.casino_room(%L)', r)) like '%can''t leave Evil Picky''s Casino until%', what || ': ' || r);
  end loop;
  perform pg_temp.check(pg_temp.err('public.casino_vip_accept()') like '%can''t leave%', what || ': no invitation');
  perform pg_temp.check(pg_temp.err('public.casino_rob()') like '%can''t leave%', what || ': no heist');
  perform public.casino_room('evil');
  perform pg_temp.check(pg_temp.d()->>'room' = 'evil' and public.casino_my_room(u) = 'evil' and pg_temp.d()->'vip'->>'status' = 'evil', what || ': still inside');
  perform pg_temp.check(pg_temp.d()->'vip'->'kick' @> '{"unseen": false, "curb": false, "can_rob": false}', what || ': not thrown out');
end $$;
select pg_temp.stuck(:A, 'at 400,000');
select pg_temp.set_bal(:A, 99999); select pg_temp.stuck(:A, 'at 99,999');
select pg_temp.check((pg_temp.d()->>'min_bet')::int = 1, 'under 100,000 the smallest bet is 1');
select pg_temp.set_bal(:A, 300); select pg_temp.stuck(:A, 'at 300');
select public.casino_take_bet(:A, 'slots', 100);
select pg_temp.check(pg_temp.bal(:A) = 200, 'and he can play');
select pg_temp.set_bal(:A, 150000); select pg_temp.stuck(:A, 'back over 100,000');
select pg_temp.check(pg_temp.err(format('public.casino_take_bet(%L, %L, 100)', :A, 'slots')) like '%Table minimum in Evil%', 'the room''s own minimum again');
select pg_temp.set_bal(:A, 20000000); select pg_temp.stuck(:A, 'at 20 million');
select pg_temp.set_bal(:A, 200000000); select pg_temp.stuck(:A, 'at 200 million');
select pg_temp.set_bal(:A, 0); select pg_temp.stuck(:A, 'broke');
select pg_temp.check(not exists (select 1 from public.casino_ledger where user_id = :A and game in ('vegas', 'robbery') and created_at > (select locked_at from public.casino_evil_locks where key = 'k')), 'no gift, no loot');
select pg_temp.check((select evil_club_at is null from public.casino_vip where user_id = :A), 'no Evil club for life');
select pg_temp.set_bal(:A, 400000);

-- Tables: his own solo table is Evil's. Somebody else's room is closed, an open table isn't.
select public.casino_sit('blackjack', true);
select pg_temp.check((select t.room from public.casino_tables t join public.casino_seats s on s.table_id = t.id where s.user_id = :A and s.left_at is null) = 'evil', 'his table is an Evil table');
select pg_temp.check(public.casino_room_shut(:A, 'vegas') like '%can''t leave%' and public.casino_room_shut(:A, 'main') like '%can''t leave%' and public.casino_room_shut(:A, null) is null, 'guests');

-- Everybody else: nothing changed, and nobody is told.
select casino_test.as_user(:C);
insert into public.casino_presence (user_id, game, seen_at) values (:A, 'blackjack', now()) on conflict (user_id) do update set game = 'blackjack', seen_at = now();
select pg_temp.check((select x->>'room' = 'main' and x::text !~* 'evil' from jsonb_array_elements(public.casino_join_view(:C)->'playing') x where (x->>'id')::bigint = (select id from public.casino_presence where user_id = :A)), 'the floor list doesn''t say');
select pg_temp.check(pg_temp.d()->>'room' = 'main' and not pg_temp.d()->'vip' ? 'lock' and public.casino_vip_min(:C) = 5000, 'an unlocked player');
select casino_test.as_user(:B);
select public.casino_room('main') is null, public.casino_room('vegas') is null;
select pg_temp.check(pg_temp.d() @> '{"room": "vegas", "min_bet": 5000}', 'Las Vegas is open for B');
select pg_temp.set_bal(:B, 50000);
select pg_temp.check(pg_temp.d()->'vip' @> '{"status": "out", "kick": {"unseen": true, "can_rob": true}}', 'and the normal rules');

-- Offers wait.
select pg_temp.check((select not (x->>'allowed')::boolean from jsonb_array_elements(public.casino_promo_stats()) x where x->>'user_id' = :A), 'no offers while he''s in');

-- The page can't open or shut it.
set role authenticated;
select pg_temp.check(pg_temp.err(format('public.casino_evil_free(%L)', :A)) like '%permission denied%', 'free is ours');
select pg_temp.check(pg_temp.err(format('public.casino_evil_lock(%L, %L, 24, %L, %L)', 'x', :B, '', '')) like '%permission denied%', 'lock is ours');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_evil_locks)') like '%permission denied%', 'and so is the list');
reset role;

-- 24 hours later, by itself: where he would have been.
select casino_test.as_user(:A);
update public.casino_evil_locks set locked_at = locked_at - interval '24 hours', until = until - interval '24 hours' where key = 'k';
select pg_temp.check(public.casino_evil_locked(:A) is null and not pg_temp.d()->'vip' ? 'lock' and pg_temp.d()->>'room' = 'main', 'out');
select public.casino_room('main') is null;
select pg_temp.check(pg_temp.d()->'vip' @> '{"status": "invited", "paid": true}', 'a new invitation, without the gift');
select pg_temp.check((public.casino_vip_accept()->>'balance')::bigint = 400000, 'accepted, no chips');
select pg_temp.check(pg_temp.d()->>'room' = 'vegas', 'and Las Vegas takes him back');
select pg_temp.check(pg_temp.err('public.casino_room(''evil'')') like '%take guests%', 'Evil Picky''s doesn''t');

-- Let out early.
select public.casino_evil_lock('k2', :A, 24, '', '', true);
select pg_temp.check(pg_temp.d()->>'room' = 'evil', 'in again');
select pg_temp.check(public.casino_evil_free(:A) @> '{"let_out": true, "room": "vegas"}', 'let out, back to where he was');
select pg_temp.check(public.casino_evil_free(:A) @> '{"let_out": false}', 'only once');

-- Armed: nothing shows until he tries to play. Then the bet is refused, the clock starts, and the scene is his once.
create or replace function pg_temp.gate(u uuid, fn text) returns text language plpgsql as $$
declare h text; begin perform set_config('request.path', '/rpc/' || fn, true); perform public.casino_evil_gate(u); perform set_config('request.path', '', true); return null;
exception when others then get stacked diagnostics h = pg_exception_hint; return h; end $$;
select public.casino_evil_lock('k3', :A, 24, 'w', 's');
select pg_temp.check(pg_temp.d()->>'room' = 'vegas' and not pg_temp.d()->'vip' ? 'lock' and public.casino_evil_locked(:A) is null, 'armed: he sees nothing');
do $$ declare f text; begin
  foreach f in array array['casino_status', 'casino_room', 'casino_sit', 'casino_bj_act', 'casino_vp_draw', 'casino_store_tap', 'casino_craps_state'] loop
    perform pg_temp.check(pg_temp.gate('22222222-2222-2222-2222-222222222222', f) is null, 'not play: ' || f); end loop;
  foreach f in array array['casino_bj_bet', 'casino_bj_bet2', 'casino_craps_roll', 'casino_holdem_buyin', 'casino_holdem_solo', 'casino_mkt_bet', 'casino_plinko_bet', 'casino_race_bet', 'casino_race_add_bet',
      'casino_rocket_bet', 'casino_roulette_spin', 'casino_slot_spin', 'casino_slots_spin', 'casino_sports_bet', 'casino_sports_live_bet', 'casino_story_bet', 'casino_ten_bet', 'casino_title_bet', 'casino_vp_deal', 'casino_vpx_deal'] loop
    perform pg_temp.check(to_regprocedure('public.' || f || '()') is not null or exists (select 1 from pg_proc where proname = f), 'there is a ' || f);
    perform pg_temp.check(pg_temp.gate('22222222-2222-2222-2222-222222222222', f) = 'evil_lock_scene', 'play: ' || f);
    perform pg_temp.check(pg_temp.gate('44444444-4444-4444-4444-444444444444', f) is null, 'nobody else: ' || f); end loop;
end $$;
-- a hand in progress finishes first
select public.casino_sit('blackjack', true) is null;
update public.casino_seats set riding = 5000 where user_id = :A and left_at is null;
select pg_temp.check(pg_temp.gate(:A, 'casino_bj_bet2') is null and not (public.casino_evil_caught()->>'scene')::boolean, 'mid-hand: later');
select pg_temp.check(public.casino_evil_locked(:A) is null, 'still armed');
update public.casino_seats set riding = 0 where user_id = :A and left_at is null;
insert into public.casino_play_streaks (user_id, ad_secs, started_at, last_at) values (:A, 1700, now(), now()) on conflict (user_id) do update set ad_secs = 1700;
create temp table b3 as select pg_temp.bal(:A) b;
create temp table c3 as select public.casino_evil_caught() j;
select pg_temp.check((select (j->>'scene')::boolean and j->'diamond'->>'room' = 'evil' and (j->'diamond'->'vip'->'lock'->>'left_s')::int = 86400 from c3), 'caught: the full 24 hours from now');
select pg_temp.check(not (public.casino_evil_caught()->>'scene')::boolean, 'one scene, whichever tab asks');
select pg_temp.check(pg_temp.gate(:A, 'casino_slot_spin') is null, 'and then he can play, in there');
select pg_temp.check(pg_temp.bal(:A) = (select b from b3), 'no chips taken');
select casino_test.as_user(:B);
select pg_temp.check(not (public.casino_evil_caught()->>'scene')::boolean and public.casino_evil_locked(:B) is null, 'asking for it yourself does nothing');

-- More ads, only his, only while he's in.
select pg_temp.check((select ad_secs = 0 from public.casino_play_streaks where user_id = :A), 'from zero');
select pg_temp.check(public.casino_ad_every(:A) = interval '5 minutes' and public.casino_ad_every(:B) = interval '30 minutes', 'every 5 minutes');
select public.casino_store_put(jsonb_build_array(jsonb_build_object('id', 'zip', 'sort', 1, 'name', 'zip', 'blurb', 'x', 'price', '$1', 'url', 'https://x.test/', 'img', 'https://x.test/')), false) is null;
update public.casino_extras_cfg set enabled = true where part in ('punish', 'ad');
update public.casino_lounge_cfg set store = true;
insert into public.casino_play_streaks (user_id) values (:B) on conflict do nothing;
update public.casino_play_streaks set ad_secs = 299, started_at = now(), last_at = now(), ad_at = null;
select pg_temp.check(public.casino_punish_why(:A) is null, '4:59: not yet');
update public.casino_play_streaks set ad_secs = 300;
select pg_temp.check(public.casino_punish_why(:A) = 'total' and public.casino_punish_why(:B) is null, '5 minutes: his ad, nobody else''s');
update public.casino_seats set left_at = now() where user_id = :A and left_at is null;
select casino_test.as_user(:A);
select public.casino_sit('blackjack', true) is null; update public.casino_seats set riding = 5000 where user_id = :A and left_at is null;
select pg_temp.check(public.casino_punish_why(:A) is null, 'never mid-hand'); update public.casino_seats set riding = 0 where user_id = :A and left_at is null;
select pg_temp.check(public.casino_punish_take() = 'total', 'shown');
select pg_temp.check(public.casino_punish_take() is null, 'once');
select pg_temp.check((public.casino_evil_lock_view(:A)->>'ads_every')::int = 5, 'and the card says so');
update public.casino_play_streaks set ad_secs = 300, last_at = now(), ad_at = now() - interval '3 minutes';
select pg_temp.check(public.casino_punish_why(:A) is null, 'not on top of the last one');
update public.casino_play_streaks set ad_at = now() - interval '5 minutes';
select pg_temp.check(public.casino_punish_why(:A) = 'total' and public.casino_punish_why(:B) is null, 'the next one, 5 minutes on');
update public.casino_play_streaks set ad_secs = 1800;
select pg_temp.check(public.casino_punish_why(:B) is null, 'everybody else keeps the 10 minutes between two');
update public.casino_play_streaks set ad_at = null, ad_secs = 0;
insert into public.casino_broke_nights (user_id, night, refills) values (:A, public.casino_night(), 3), (:B, public.casino_night(), 3) on conflict (user_id, night) do update set refills = 3, shown_at = null;
select pg_temp.check(public.casino_punish_why(:A) = 'broke' and public.casino_punish_why(:B) is null, 'the third refill instead of the sixth');
update public.casino_play_streaks set ad_secs = 1000;
update public.casino_evil_locks set until = now() where key = 'k3';
select pg_temp.check(public.casino_punish_why(:A) is null and public.casino_ad_every(:A) = interval '30 minutes' and public.casino_punish_at(:A) = 6, 'over: like everybody again');

-- Called off before it happened.
select public.casino_evil_lock('k4', :A, 24, '', '');
select pg_temp.check(public.casino_evil_free(:A) @> '{"let_out": true}' and pg_temp.gate(:A, 'casino_slot_spin') is null, 'off again');
select pg_temp.check(not (public.casino_evil_caught()->>'scene')::boolean, 'no scene left');

-- The way out: kidnapping Mrs. Picky (20261231160000). Only with the offer on, only while he's in, once; no chips, and the gift's clock stays.
\set D '''11111111-1111-1111-1111-111111111111'''
select casino_test.as_user(:D), public.casino_enter(), pg_temp.set_bal(:D, 400000);
select public.casino_vip_accept();
create temp table g0 as select gift_at, pg_temp.bal(:D) b, (select count(*) from public.casino_ledger where user_id = :D) n from public.casino_vip where user_id = :D;
select pg_temp.check(pg_temp.err('public.casino_evil_kidnap()') like '%already free to go%', 'not punished');
select public.casino_evil_lock('m', :D, 24, 'w', 's');
select pg_temp.check(pg_temp.err('public.casino_evil_kidnap()') like '%already free to go%', 'armed: the same answer, so nothing is given away');
update public.casino_evil_locks set offer = true where key = 'm';
select pg_temp.check(pg_temp.err('public.casino_evil_kidnap()') like '%already free to go%' and pg_temp.d()::text !~ 'offer', 'armed with the offer: still nothing');
update public.casino_evil_locks set offer = false where key = 'm';
select public.casino_evil_caught();
select pg_temp.check(pg_temp.d()->'vip'->'lock' is not null and not pg_temp.d()->'vip'->'lock' ? 'offer' and pg_temp.err('public.casino_evil_kidnap()') like '%already free to go%', 'a lock without the offer');
update public.casino_evil_locks set offer = true where key = 'm';
select pg_temp.check(pg_temp.d()->'vip'->'lock' @> '{"offer": true}', 'offered');
select pg_temp.check(public.casino_ad_every(:D) = interval '5 minutes', 'ads every 5 minutes');
select pg_temp.check(public.casino_evil_kidnap() @> '{"ok": true, "diamond": {"room": "vegas", "vip": {"status": "vegas"}}}', 'it works');
select pg_temp.check(public.casino_evil_locked(:D) is null and not pg_temp.d()->'vip' ? 'lock' and public.casino_ad_every(:D) = public.casino_ad_every(), 'the lock and the ads are gone');
create temp table k0 as select kidnap_at from public.casino_evil_locks where key = 'm';
select public.casino_evil_kidnap();
select pg_temp.check((select kidnap_at from public.casino_evil_locks where key = 'm') = (select kidnap_at from k0), 'again changes nothing');
select pg_temp.check((select v.gift_at = g.gift_at and pg_temp.bal(:D) = g.b and (select count(*) from public.casino_ledger where user_id = :D) = g.n from g0 g, public.casino_vip v where v.user_id = :D), 'no chips, and the gift''s 24 hours run on');
do $$ declare u uuid := '11111111-1111-1111-1111-111111111111'; begin
  for i in 1..5 loop
    perform pg_temp.set_bal(u, 99999); perform public.casino_vip_sync(u); perform pg_temp.set_bal(u, 100001); perform public.casino_vip_sync(u);
    perform pg_temp.check(pg_temp.d()->'vip' @> '{"status": "invited", "paid": true}' and (public.casino_vip_accept()->>'balance')::bigint = 100001, 'dipping after the kidnapping pays nothing');
  end loop;
end $$;
-- his time ran out first
select public.casino_evil_lock('m2', :D, 24, 'w', 's', true);
update public.casino_evil_locks set offer = true, locked_at = locked_at - interval '1 day', until = until - interval '1 day' where key = 'm2';
select pg_temp.check((select kidnap_at is null from public.casino_evil_locks where key = 'm2') and pg_temp.d()->'vip'->>'status' = 'vegas', 'out by himself');
set role anon;
select pg_temp.check(pg_temp.err('public.casino_evil_kidnap()') like '%permission denied%', 'not for strangers');
reset role;
