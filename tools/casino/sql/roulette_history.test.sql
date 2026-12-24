-- Roulette's history rows say what the spin really paid (12-23): the row's payout is every chip the ledger credited for
-- the spin (winners plus the room's bonus), 0 for a loss. Until 20261224180000 it was one whole bet too high. That
-- migration also corrects the old rows, once, against the ledger.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
-- one statement per spin: a spin's ledger rows and its history row share their transaction's time
create or replace function pg_temp.spin(bets text, pocket int, stake bigint, pays bigint, what text) returns void language plpgsql as $$
declare u uuid := '44444444-4444-4444-4444-444444444444'; r jsonb; h jsonb; b0 bigint; b1 bigint;
begin
  select balance into b0 from public.casino_wallets where user_id = u;
  r := public.casino_roulette_resolve(u, 'european', bets::jsonb, pocket);
  select balance into b1 from public.casino_wallets where user_id = u;
  h := public.casino_history('roulette')->0;
  perform pg_temp.check((h->>'bet')::bigint = stake, format('%s: history bet %s', what, h->>'bet'));
  perform pg_temp.check((h->>'payout')::bigint = pays, format('%s: history says paid %s, it paid %s', what, h->>'payout', pays));
  perform pg_temp.check((r->>'paid')::bigint = pays, format('%s: the answer says paid %s, it paid %s', what, r->>'paid', pays));
  perform pg_temp.check(b1 - b0 = pays - stake, format('%s: the balance moved %s', what, b1 - b0));
end $$;

insert into public.casino_wallets (user_id, balance) values ('44444444-4444-4444-4444-444444444444', 0);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 60000, null);
select casino_test.as_user('44444444-4444-4444-4444-444444444444');

select pg_temp.spin('[{"kind":"red","amount":1000}]', 2, 1000, 0, 'a loss');
select pg_temp.spin('[{"kind":"red","amount":1000}]', 1, 1000, 2000, 'even money');
select pg_temp.spin('[{"kind":"red","amount":100},{"kind":"straight","nums":[1],"amount":10},{"kind":"black","amount":300}]', 1, 410, 560, 'a mixed bet');
-- a player with a bonus on wins: it is part of what was paid
update public.casino_wallets set broke_grants = 225 where user_id = '44444444-4444-4444-4444-444444444444';
select pg_temp.check((public.casino_tier('44444444-4444-4444-4444-444444444444')->>'pct')::int = 5, 'this player is Diamond (+5%)');
select pg_temp.spin('[{"kind":"red","amount":1000}]', 1, 1000, 2050, 'a win with a bonus');
-- a bowl room's bonus on the win (the trigger pays it inside the same spin)
create or replace function pg_temp.bowl() returns trigger language plpgsql as $$ begin
  if new.game = 'roulette' and new.delta > 0 then perform public.casino_apply(new.user_id, 'bowl', 77, null); end if; return null; end $$;
create trigger t_bowl after insert on public.casino_ledger for each row execute function pg_temp.bowl();
select pg_temp.spin('[{"kind":"red","amount":1000}]', 1, 1000, 2127, 'a win with a bowl bonus');
drop trigger t_bowl on public.casino_ledger;
-- and the last one: a plain loss
select pg_temp.spin('[{"kind":"red","amount":1000}]', 2, 1000, 0, 'another loss');

-- ---------- the old rows ----------
create temp table good as select id, payout from public.casino_results where game = 'roulette';
create temp table money as select (select jsonb_agg(x order by id) from public.casino_ledger x) as led, (select jsonb_agg(x order by user_id) from public.casino_wallets x) as wal;
insert into public.casino_results (user_id, game, kind, bet, payout) values ('44444444-4444-4444-4444-444444444444', 'slots', 'classic', 10, 20);
update public.casino_results set payout = payout + bet where game = 'roulette' and id <> (select max(id) from good);   -- as they were written; one is right already
\ir ../../../supabase/migrations/20261224180000_casino_roulette_history.sql
select pg_temp.check(count(*) = 6 and bool_and(r.payout = g.payout), 'every old row is what the ledger paid') from good g join public.casino_results r using (id);
\ir ../../../supabase/migrations/20261224180000_casino_roulette_history.sql
select pg_temp.check(count(*) = 6 and bool_and(r.payout = g.payout), 'running it again changes nothing') from good g join public.casino_results r using (id);
select pg_temp.check((select payout from public.casino_results where game = 'slots') = 20, 'other games are left alone');
select pg_temp.check((select jsonb_agg(x order by id) from public.casino_ledger x) = led and (select jsonb_agg(x order by user_id) from public.casino_wallets x) = wal, 'no ledger row or balance moved') from money;
-- a row that is neither right nor one bet too high: it stops and changes nothing
update public.casino_results set payout = payout + 7 where id = (select min(id) from good);
update public.casino_results set payout = payout + bet where id = (select max(id) from good);
\set ON_ERROR_STOP 0
\ir ../../../supabase/migrations/20261224180000_casino_roulette_history.sql
rollback;
\set ON_ERROR_STOP 1
select pg_temp.check((select payout from public.casino_results where id = (select max(id) from good)) = (select payout + 1000 from good order by id desc limit 1), 'a row it can''t explain stops the whole fix');
select 'roulette history: all passed';
