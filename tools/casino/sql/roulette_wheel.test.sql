-- A spin with no wheel (12-23): null slipped past "not in" and played 38 pockets with the
-- European and the American bets both open. And a bet with no amount is refused by name.
create or replace function pg_temp.refused(q text, what text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FAIL: took %', q;
exception when sqlstate 'P0001' then
  if sqlerrm not like what then raise exception 'FAIL: % said: %', q, sqlerrm; end if;
end $$;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_enter() is not null;
select pg_temp.refused($q$select public.casino_roulette_spin(null, '[{"kind":"red","amount":10}]')$q$, 'casino: pick a wheel');
select pg_temp.refused($q$select public.casino_roulette_resolve('11111111-1111-1111-1111-111111111111', null, '[{"kind":"basket","amount":10}]', 1)$q$, 'casino: pick a wheel');
select pg_temp.refused($q$select public.casino_roulette_cover(null, '{"kind":"first_four"}')$q$, 'casino: pick a wheel');
select pg_temp.refused($q$select public.casino_roulette_spin('european', '[{"kind":"red","amount":10},{"kind":"black"}]')$q$, 'casino: bet amounts are whole%');
do $$ begin
  if exists (select 1 from public.casino_ledger where game = 'roulette') then raise exception 'FAIL: a refused spin moved chips'; end if;
  if public.casino_roulette_spin('american', '[{"kind":"basket","amount":10}]')->>'wheel' <> 'american' then raise exception 'FAIL: a real spin'; end if;
end $$;
