-- Money invariants over every casino user on LOCAL. Prints violations; empty = clean.
-- 1. sum(ledger.delta) == wallet balance
select 'ledger_mismatch' as bug, w.user_id, w.balance, coalesce(l.s, 0) as ledger_sum
  from casino_wallets w left join (select user_id, sum(delta) s from casino_ledger group by 1) l using (user_id)
 where w.balance <> coalesce(l.s, 0);
-- 2. balance never negative (CHECK, but verify) and ledger balance_after never negative
select 'negative_balance', user_id, balance, null::bigint from casino_wallets where balance < 0;
select 'negative_balance_after', user_id, balance_after, id from casino_ledger where balance_after < 0;
-- 3. ledger rows chain: balance_after == running sum
select 'ledger_chain', user_id, balance_after, run
  from (select user_id, balance_after, sum(delta) over (partition by user_id order by id) run from casino_ledger) q
 where balance_after <> run;
-- 4. more than one welcome grant per user
select 'double_welcome', user_id, count(*), sum(delta) from casino_ledger where game = 'welcome' group by user_id having count(*) > 1 or sum(delta) <> 10000;
-- 5. broke grant while balance before was not 0
select 'broke_not_at_zero', user_id, balance_after - delta as before, id from casino_ledger where game = 'broke' and balance_after - delta <> 0;
-- 6. money stranded on a seat that has left (nobody can ever get it back)
select 'stranded_riding', s.user_id, s.riding, s.id from casino_seats s where s.left_at is not null and s.riding > 0;
-- 7. hold'em conservation: per table, chips on the felt == stakes in - cash outs (all seats' users still exist)
-- (solo tables against Picky's bots take in house chips by design: skipped)
with felt as (select table_id, sum(riding) r from casino_seats where game = 'holdem'
               and table_id not in (select table_id from casino_seats where game like 'holdem\_bot%')
               and table_id not in (select table_id from public.casino_holdem_nl_players where bot) group by 1),
     led as (select (note->>'table')::bigint table_id, -sum(delta) net from casino_ledger
              where game = 'holdem' and note ? 'table' group by 1)
select 'holdem_conservation', null::uuid, f.table_id, f.r - coalesce(l.net, 0)
  from felt f left join led l using (table_id) where f.r <> coalesce(l.net, 0);
-- 8. blackjack / race seats: riding must match the open bet the seat records
select 'bj_riding_vs_state', s.user_id, s.riding, s.id
  from casino_seats s join casino_tables t on t.id = s.table_id
 where s.game = 'blackjack' and s.riding > 0
   and not ((s.state->>'hand')::int in (t.hand_no, t.hand_no + 1));
select 'race_riding_orphan', s.user_id, s.riding, s.id
  from casino_seats s join casino_tables t on t.id = s.table_id
 where s.game = 'race' and s.riding > 0 and (s.state->>'race_no')::int is distinct from t.hand_no;
-- 9. at most one open round per user/game, and open poker rounds have their bet in the ledger
select 'open_round_no_debit', r.user_id, r.bet, r.id from casino_rounds r
 where r.status = 'open' and r.bet > 0
   and not exists (select 1 from casino_ledger l where l.user_id = r.user_id and l.note->>'round_id' = r.id::text and l.delta = -r.bet);
