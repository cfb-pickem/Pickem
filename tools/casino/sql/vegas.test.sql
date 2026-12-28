-- Picky's Casino Las Vegas, the Players Clubs, the heist, Evil Picky's Casino and
-- the $10 Million Club door (20261212130000_casino_vegas.sql). Run: tools/casino/run.sh vegas
-- Every statement commits on its own, so the deferred VIP sync runs between them
-- the way it does after a real bet.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.vip(u uuid) returns public.casino_vip language sql as $$
  select * from public.casino_vip where user_id = u $$;
-- one spin of three Foam Fingers at the 5,000 table minimum (5x: pays 25,000, net 20,000); returns what the wallet moved
create or replace function pg_temp.jackpot(u uuid) returns bigint language plpgsql as $$
declare b0 bigint := pg_temp.bal(u);
begin perform public.casino_slots_resolve(u, 5000, array[6, 2, 2]); return pg_temp.bal(u) - b0; end $$;

-- A = Seeded (team 2): a playoff team, so this also proves the league-wide door.
-- B = Loser 2 (team 4). L = Loser (team 1): never goes to Vegas.
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.casino_enter() @> '{"balance": 10000}', 'A walks in with 10,000');
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_enter();
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_enter();
reset role;

-- Before any Vegas trip the reload is the normal one: at 0 nothing lands by itself.
update public.casino_wallets set balance = 0 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 0, 'no club, no auto reload');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'balance')::bigint = 1000, 'normal reload with the statement');
reset role;

-- THE INVITE: nothing under 100,000; crossing it invites.
update public.casino_wallets set balance = 99999 where user_id = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.vip('22222222-2222-2222-2222-222222222222') is null, 'under 100k: no invite');
update public.casino_wallets set balance = 100000 where user_id = '22222222-2222-2222-2222-222222222222';
select pg_temp.check((pg_temp.vip('22222222-2222-2222-2222-222222222222')).status = 'invited', 'crossing 100k invites');
select pg_temp.check((pg_temp.vip('22222222-2222-2222-2222-222222222222')).invite_no = 1, 'invite number 1');
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.casino_status()->'diamond'->'vip' @> '{"status": "invited", "gift": 50000, "club": false, "last_name": "Seeded"}', 'page sees the invite');
select pg_temp.check(pg_temp.err('public.casino_room(''vegas'')') like '%invitation only%', 'no Vegas before accepting');
-- ACCEPT: +50,000 once, the room opens, Players Club for life.
select pg_temp.check((public.casino_vip_accept()->>'balance')::bigint = 150000, 'accept pays 50,000');
select pg_temp.check(pg_temp.err('public.casino_vip_accept()') like '%no invitation%', 'the same invite can''t be accepted twice');
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "vegas", "room_pct": 2, "max_bet": null}', 'in the Vegas room, +2, no max bet');
select pg_temp.check(public.casino_status()->'diamond'->'vip' @> '{"status": "vegas", "club": true, "trips": 1}', 'Players Club member');
reset role;
select pg_temp.check(pg_temp.bal('22222222-2222-2222-2222-222222222222') = 150000, 'paid exactly once');
select pg_temp.check((select count(*) from public.casino_ledger where note ? 'vegas_gift') = 1, 'one gift row');

-- THE BOOST: +2% only in Vegas, stacking with Diamond (5 -> 7).
select pg_temp.check(pg_temp.jackpot('22222222-2222-2222-2222-222222222222') = -5000 + 25000 + 400, 'Vegas +2% (no tier)');
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select public.casino_room('main');
reset role;
select pg_temp.check(pg_temp.jackpot('22222222-2222-2222-2222-222222222222') = -5000 + 25000, 'main floor: no boost');
update public.casino_wallets set broke_grants = 225 where user_id = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.jackpot('22222222-2222-2222-2222-222222222222') = -5000 + 25000 + 1000, 'Diamond on the main floor: 5%');
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select public.casino_room('vegas');
reset role;
select pg_temp.check(pg_temp.jackpot('22222222-2222-2222-2222-222222222222') = -5000 + 25000 + 1400, 'Diamond in Vegas: 7%');
update public.casino_wallets set broke_grants = 500 where user_id = '22222222-2222-2222-2222-222222222222';
select pg_temp.check(pg_temp.jackpot('22222222-2222-2222-2222-222222222222') = -5000 + 25000 + 2400, 'Black Diamond in Vegas: 12%');
update public.casino_wallets set broke_grants = 0 where user_id = '22222222-2222-2222-2222-222222222222';
-- No max bet in Vegas (Charlie 2026-12-12; 20261213035000_casino_vegas_no_max.sql).
select pg_temp.check(pg_temp.err('public.casino_take_bet(''22222222-2222-2222-2222-222222222222'', ''slots'', 50001)') is null, 'Vegas: no 50,000 cap');

-- Money on the felt still counts: a bet never kicks anyone out, losing it does.
update public.casino_wallets set balance = 100000 where user_id = '22222222-2222-2222-2222-222222222222';
do $$ begin
  update public.casino_wallets set balance = balance - 60000 where user_id = '22222222-2222-2222-2222-222222222222';
  insert into public.casino_rounds (user_id, game, bet) values ('22222222-2222-2222-2222-222222222222', 'poker', 60000);
end $$;
select pg_temp.check((pg_temp.vip('22222222-2222-2222-2222-222222222222')).status = 'vegas', 'a bet on the felt: still in Vegas');
-- KICKED OUT: the hand settles as a loss.
update public.casino_rounds set status = 'done', payout = 0 where user_id = '22222222-2222-2222-2222-222222222222' and status = 'open';
select pg_temp.check((pg_temp.vip('22222222-2222-2222-2222-222222222222')).status = 'out', 'losing it kicks them out');
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "main", "room_pct": 0}', 'back on the main floor, no boost');
select pg_temp.check(public.casino_status()->'diamond'->'vip'->'kick' @> '{"no": 1, "from": "vegas", "unseen": true, "curb": true, "can_rob": true}', 'throw-out waiting to be shown');
select pg_temp.check(pg_temp.err('public.casino_room(''vegas'')') like '%invitation only%', 'Vegas door shut');
select pg_temp.check(public.casino_vip_seen(1)->'diamond'->'vip'->'kick' @> '{"unseen": false, "curb": true}', 'throw-out shown once, curb next');
reset role;
select pg_temp.check(pg_temp.jackpot('22222222-2222-2222-2222-222222222222') = -5000 + 25000, 'no boost after the kick');

-- RE-ENTRY: climbing back over 100,000 is a new invite, without a second 50,000 (vegas_gift.test.sql).
update public.casino_wallets set balance = 120000 where user_id = '22222222-2222-2222-2222-222222222222';
select pg_temp.check((pg_temp.vip('22222222-2222-2222-2222-222222222222')).status = 'invited'
                     and (pg_temp.vip('22222222-2222-2222-2222-222222222222')).invite_no = 2, 're-invited');
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check((public.casino_vip_accept()->>'balance')::bigint = 120000, 'no 50,000 on the second accept');
select pg_temp.check(pg_temp.err('public.casino_vip_accept()') like '%no invitation%', 'the second invite is used up too');
reset role;
select pg_temp.check((select count(*) from public.casino_ledger where note ? 'vegas_gift') = 1, 'one gift, two invites');
-- Not now: dipping under 100k while only invited quietly withdraws it (no kick).
update public.casino_wallets set balance = 50000 where user_id = '44444444-4444-4444-4444-444444444444';
update public.casino_wallets set balance = 100000 where user_id = '44444444-4444-4444-4444-444444444444';
update public.casino_wallets set balance = 90000 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'none'
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).kick_no = 0, 'an unaccepted invite just lapses');

-- THE HEIST, failed, as a Players Club member: seized to 0, then the club posts bail.
update public.casino_wallets set balance = 2500 where user_id = '22222222-2222-2222-2222-222222222222';
select pg_temp.check((pg_temp.vip('22222222-2222-2222-2222-222222222222')).kick_no = 2, 'kick 2');
select pg_temp.check(pg_temp.err('public.casino_rob_resolve(''22222222-2222-2222-2222-222222222222'', 0.5)') is null, 'robbery attempt runs');
select pg_temp.check(pg_temp.bal('22222222-2222-2222-2222-222222222222') = 1000, 'seized, then 1,000 club bail, got ' || pg_temp.bal('22222222-2222-2222-2222-222222222222'));
select pg_temp.check((select note->>'what' from public.casino_ledger where game = 'robbery' order by id desc limit 1) = 'robbery failed'
                     and (select delta from public.casino_ledger where game = 'robbery' order by id desc limit 1) = -2500, 'logged robbery failed, all 2,500 seized');
select pg_temp.check((select count(*) from public.casino_ledger where note->>'auto' = 'players club auto-reload') = 1, 'one club reload');
select pg_temp.check((select broke_grants from public.casino_wallets where user_id = '22222222-2222-2222-2222-222222222222') = 1, 'club reload counts as a reload');
select pg_temp.check((select success from public.casino_rob_log) = false and (select count(*) from public.casino_rob_log) = 1, 'attempt logged');
select pg_temp.check(pg_temp.err('public.casino_rob_resolve(''22222222-2222-2222-2222-222222222222'', 0.01)') like '%one heist per throw-out%', 'one try per throw-out');
select pg_temp.check((pg_temp.vip('22222222-2222-2222-2222-222222222222')).status = 'out', 'still out after the failed job');
-- Retried / repeated syncs never pay the club twice.
select public.casino_vip_sync('22222222-2222-2222-2222-222222222222');
select public.casino_vip_sync('22222222-2222-2222-2222-222222222222');
select pg_temp.check(pg_temp.bal('22222222-2222-2222-2222-222222222222') = 1000, 'no double credit');

-- A thrown-out player outside every club (B, set up by hand) gets no auto bail: Post bail it is.
insert into public.casino_vip (user_id, status, invite_no, paid_invite, trips, kick_no, kick_from)
values ('44444444-4444-4444-4444-444444444444', 'out', 1, 1, 1, 1, 'vegas')
on conflict (user_id) do update set status = 'out', kick_no = 1, kick_from = 'vegas', club_at = null, evil_club_at = null;
update public.casino_wallets set balance = 3000 where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_rob_resolve('44444444-4444-4444-4444-444444444444', 0.99);
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444') = 0, 'non-member: stays at 0');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check((public.casino_broke('Chuck P is the smartest CFB Genius I have ever met')->>'balance')::bigint = 1000, 'non-member: Post bail with the statement');
reset role;

-- THE HEIST, success: +150,000, straight into Evil Picky's Casino, Evil club for life.
update public.casino_vip set kick_no = 2 where user_id = '44444444-4444-4444-4444-444444444444';
update public.casino_wallets set balance = 5000 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check(public.casino_rob_resolve('44444444-4444-4444-4444-444444444444', 0.199) @> '{"success": true, "loot": 150000, "balance": 155000}', 'a roll under the odds wins');
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'evil'
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).evil_club_at is not null, 'in the Evil casino and its club');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "evil", "room_pct": -2}', 'no invite: dropped right in, -2');
select pg_temp.check(pg_temp.err('public.casino_vip_accept()') like '%no invitation%', 'nothing to accept for Evil');
-- The odds are a house secret: never in what the page gets.
select pg_temp.check(not (public.casino_status()->'diamond'->'vip' ? 'rob_odds'), 'the page never sees the heist odds');
select pg_temp.check(public.casino_status()::text !~ 'rob_odds|0\.2[^0-9]', 'no odds anywhere in casino_status');
reset role;
-- Robbing pays the loot and only the loot: no Vegas gift on the way into Evil, not
-- even after repeated syncs (Charlie 2026-12-12).
select public.casino_vip_sync('44444444-4444-4444-4444-444444444444');
select public.casino_vip_sync('44444444-4444-4444-4444-444444444444');
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'evil', 'syncs keep a robber in Evil (no invite)');
select pg_temp.check((select count(*) from public.casino_ledger where user_id = '44444444-4444-4444-4444-444444444444'
                       and (note ? 'vegas_gift' or game = 'vegas')) = 0, 'no 50,000 Vegas gift for a robber');
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = '44444444-4444-4444-4444-444444444444'
                       and game = 'robbery' and delta > 0) = 150000, 'exactly 150,000 for the job');
-- Evil odds: -2 with no tier, Diamond 3, Black 8.
select pg_temp.check(pg_temp.jackpot('44444444-4444-4444-4444-444444444444') = -5000 + 25000 - 400, 'Evil -2%');
update public.casino_wallets set broke_grants = 225 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check(pg_temp.jackpot('44444444-4444-4444-4444-444444444444') = -5000 + 25000 + 600, 'Diamond in Evil: 3%');
update public.casino_wallets set broke_grants = 500 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check(pg_temp.jackpot('44444444-4444-4444-4444-444444444444') = -5000 + 25000 + 1600, 'Black in Evil: 8%');
update public.casino_wallets set broke_grants = 0 where user_id = '44444444-4444-4444-4444-444444444444';
-- The clamp: however evil the config, a win pays back at least the stake.
create or replace function public.casino_vip_cfg() returns jsonb language sql stable as $$
  select jsonb_build_object('at', 100000, 'gift', 50000, 'vegas_pct', 2, 'evil_pct', -500,
    'club_name', 'x', 'evil_club_name', 'y', 'club_reload', 1000, 'rob_odds', 0.20, 'rob_loot', 150000,
    'tenm_at', 10000000, 'tenm_pct', 0, 'tenm_min', 100000) $$;
select pg_temp.check(pg_temp.jackpot('44444444-4444-4444-4444-444444444444') = 0, 'clamped: the stake comes back, nothing less');
create or replace function public.casino_vip_cfg() returns jsonb language sql stable as $$
  select jsonb_build_object('at', 100000, 'gift', 50000, 'vegas_pct', 2, 'evil_pct', -2,
    'club_name', 'Picky''s Players Club', 'evil_club_name', 'Evil Picky''s Players Club', 'club_reload', 1000,
    'rob_odds', 0.20, 'rob_loot', 150000, 'tenm_at', 10000000, 'tenm_pct', 0, 'tenm_min', 100000) $$;
-- Evil's door closes under 100,000 too, and the curb is offered again.
update public.casino_wallets set balance = 40000 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check((pg_temp.vip('44444444-4444-4444-4444-444444444444')).status = 'out'
                     and (pg_temp.vip('44444444-4444-4444-4444-444444444444')).kick_from = 'evil', 'thrown out of the Evil casino');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(public.casino_status()->'diamond'->'vip'->'kick' @> '{"from": "evil", "can_rob": true}', 'rob-or-go-back again');
select pg_temp.check(pg_temp.err('public.casino_room(''evil'')') like '%break in%', 'Evil door shut');
select pg_temp.check(public.casino_vip_back()->'diamond'->'vip'->'kick' @> '{"curb": false, "can_rob": true}', 'go back: curb closed, the try stays for this kick');
reset role;
-- Evil club alone: one 1,000 per bankruptcy.
update public.casino_wallets set balance = 0 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444') = 1000
                     and (select note->>'club' from public.casino_ledger where note ? 'auto' order by id desc limit 1) = 'evil', 'Evil club bail');
-- Both clubs: still one 1,000.
update public.casino_vip set club_at = now() where user_id = '44444444-4444-4444-4444-444444444444';
update public.casino_wallets set balance = 0 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444') = 1000, 'two clubs never double-pay');
select pg_temp.check((select count(*) from public.casino_ledger where user_id = '44444444-4444-4444-4444-444444444444' and note ? 'auto') = 2, 'one row per bankruptcy');

-- THE $10 MILLION CLUB: open at 10,000,000, no max, 100,000 minimum; shuts below.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.err('public.casino_room(''tenm'')') like '%10,000,000%', 'Club shut under 10M');
reset role;
update public.casino_wallets set balance = 10000000 where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_room('tenm') @> '{"room": "tenm"}', 'Club opens at 10M');
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "tenm", "max_bet": null, "min_bet": 100000, "room_pct": 0}', 'Club limits');
reset role;
select pg_temp.check(pg_temp.err('public.casino_take_bet(''11111111-1111-1111-1111-111111111111'', ''slots'', 99999)') like '%smallest bet is a diamond%', 'min bet 100,000');
select pg_temp.check(pg_temp.err('public.casino_take_bet(''11111111-1111-1111-1111-111111111111'', ''slots'', 2000000)') is null, 'no max bet');
select pg_temp.check(public.casino_my_room('11111111-1111-1111-1111-111111111111') = 'main', 'under 10M after the bet: Club shut');
select pg_temp.check(pg_temp.err('public.casino_take_bet(''11111111-1111-1111-1111-111111111111'', ''slots'', 60000)') like '%1 to 50,000%', 'regular cap back');

-- Who may call what.
set role anon;
select pg_temp.check(pg_temp.err('public.casino_rob()') like 'permission denied%', 'anon can''t rob');
select pg_temp.check(pg_temp.err('public.casino_vip_accept()') like 'permission denied%', 'anon can''t accept');
select pg_temp.check(jsonb_array_length(public.casino_badges()) >= 3, 'badges are public like the leaderboard');
reset role;
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check(pg_temp.err('public.casino_rob_resolve(''22222222-2222-2222-2222-222222222222'', 0)') like 'permission denied%', 'no rigged rolls from the page');
select pg_temp.check(pg_temp.err('public.casino_vip_sync(''22222222-2222-2222-2222-222222222222'')') like 'permission denied%', 'sync is internal');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_vip)') like 'permission denied%', 'vip table closed');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_rob_log)') like 'permission denied%', 'rob log closed');
select pg_temp.check(pg_temp.err('public.casino_rob()') like '%one heist per throw-out%', 'the public rob runs the same rules');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check(pg_temp.err('public.casino_rob()') like '%league members only%', 'no team: no heist');
reset role;
select pg_temp.check((select bool_and(r >= 0 and r < 1) from (select public.casino_secure_roll() r from generate_series(1, 2000)) x), 'secure roll in [0,1)');
select pg_temp.check((select avg((public.casino_secure_roll() < 0.2)::int) from generate_series(1, 20000)) between 0.18 and 0.22, 'secure roll is uniform');
select pg_temp.check((select x @> '{"vegas": false, "club": true}' from jsonb_array_elements(public.casino_badges()) x where (x->>'team_id')::int = 2), 'A: Players Club badge');
select pg_temp.check((select x @> '{"evil_club": true}' from jsonb_array_elements(public.casino_badges()) x where (x->>'team_id')::int = 4), 'B: Evil club badge');
