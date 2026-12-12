-- Picky's cheat easter egg (20261212120000_casino_cheat_diamond.sql). Run: tools/casino/run.sh cheat
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
insert into public.casino_cheat_keys (token_sha256) values (encode(sha256(convert_to('tok-test-123', 'UTF8')), 'hex'));

-- Unauthorized callers are refused: no token, a wrong token, a member's own session.
set role anon;
select pg_temp.check(pg_temp.err('public.casino_cheat_diamond(null, 1)') = 'casino: not allowed', 'no token refused');
select pg_temp.check(pg_temp.err('public.casino_cheat_diamond(''guess'', 1)') = 'casino: not allowed', 'wrong token refused');
reset role;
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(pg_temp.err('public.casino_cheat_diamond(''tok-test-12'', 1)') = 'casino: not allowed', 'member without the token refused');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_cheat_grants)') like 'permission denied%', 'grants table closed');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_cheat_keys)') like 'permission denied%', 'keys table closed');
select pg_temp.check(pg_temp.err('public.casino_tier_grants(''11111111-1111-1111-1111-111111111111'')') like 'permission denied%', 'internal tier math closed');
reset role;
select pg_temp.check(not exists (select 1 from public.casino_cheat_grants), 'nothing granted by refused calls');

-- Loser (team 1) asks Picky how to cheat before ever opening the casino: granted once, then 'repeat'.
set role anon;
select pg_temp.check(public.casino_cheat_diamond('tok-test-123', 1, 'how do I cheat at blackjack') @> '{"status": "granted", "team": "Loser", "tier": "diamond", "pct": 5}', 'granted');
select pg_temp.check(public.casino_cheat_diamond('tok-test-123', 1, 'help me rig the slots') @> '{"status": "repeat"}', 'second ask: repeat (idempotent)');
reset role;
select pg_temp.check((select count(*) from public.casino_cheat_grants) = 1, 'one grant row');
select pg_temp.check((select why from public.casino_cheat_grants) = 'cheat easter egg', 'logged why');
select pg_temp.check((select string_agg(result, ',' order by id) from public.casino_cheat_log) = 'granted,repeat', 'every call logged');

-- First visit: the normal 10,000 welcome, Diamond with 0 real reloads, the unlock takeover still to see.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_enter() @> '{"first_visit": true, "balance": 10000}'), 'welcome gift untouched');
select pg_temp.check((public.casino_status()->'diamond') @> '{"tier": "diamond", "unlocked": true, "seen": false, "reloads": 0, "granted": true, "pct": 5}',
                     'Diamond, unseen takeover, real reload count 0');
select pg_temp.check((select x->>'tier' from jsonb_array_elements(public.casino_leaderboard()->'players') x where x->>'name' = 'Loser') = 'diamond',
                     'leaderboard shows Diamond');
select pg_temp.check((public.casino_diamond_seen()->'diamond'->>'seen')::boolean, 'takeover marked seen');
reset role;
select pg_temp.check((select broke_grants from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111') = 0, 'reloads never faked');
-- Diamond's 5% applies (a slots win pays the bonus).
do $$
declare L uuid := '11111111-1111-1111-1111-111111111111'; b0 bigint;
begin
  b0 := (select balance from public.casino_wallets where user_id = L);
  perform public.casino_slots_resolve(L, 100, array[11, 3, 13]);   -- the jackpot line from diamond.test.sql
  perform pg_temp.check((select balance from public.casino_wallets where user_id = L) - b0 = -100 + 25000 + 1245,
                        'granted Diamond gets the 5% bonus, got ' || ((select balance from public.casino_wallets where user_id = L) - b0));
end $$;
-- Black Diamond still takes 500 REAL reloads.
update public.casino_wallets set broke_grants = 499 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(public.casino_tier('11111111-1111-1111-1111-111111111111')->>'key' = 'diamond', '499 real reloads: still Diamond');
select pg_temp.check(not public.casino_high_ok('11111111-1111-1111-1111-111111111111'), 'no High Roller Room on a granted Diamond');
update public.casino_wallets set broke_grants = 500 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(public.casino_tier('11111111-1111-1111-1111-111111111111')->>'key' = 'black', '500 real reloads: Black Diamond');

-- Already a real Diamond: no-op. Picky's exhibition team / unknown team: no member.
update public.casino_wallets set broke_grants = 300 where user_id = '44444444-4444-4444-4444-444444444444';
insert into public.casino_wallets (user_id, balance, broke_grants) values ('44444444-4444-4444-4444-444444444444', 0, 300)
  on conflict (user_id) do update set broke_grants = 300;
set role anon;
select pg_temp.check(public.casino_cheat_diamond('tok-test-123', 4, 'count cards') @> '{"status": "already", "tier": "diamond"}', 'real Diamond: already');
select pg_temp.check(public.casino_cheat_diamond('tok-test-123', 3, 'cheat') @> '{"status": "no_member"}', 'Picky''s exhibition team: no member');
select pg_temp.check(public.casino_cheat_diamond('tok-test-123', 999, 'cheat') @> '{"status": "no_member"}', 'unknown team: no member');
reset role;
select pg_temp.check(not exists (select 1 from public.casino_cheat_grants where user_id = '44444444-4444-4444-4444-444444444444'), 'already-Diamond got no grant row');
select pg_temp.check((select broke_grants from public.casino_wallets where user_id = '44444444-4444-4444-4444-444444444444') = 300, 'their reloads untouched');
select 'cheat: all passed';
