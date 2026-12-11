-- Picky's Losers Casino: the public Leaderboard (Charlie, 2026-12-10).
--
-- Casino balances are public now. casino_leaderboard() returns every casino
-- player (everyone with a wallet), ranked by current balance, with ONLY these
-- public fields: rank, team_id, name, balance, peak balance, times broke (Chuck P
-- phrase refills), biggest single win, progress toward the 1,000,000 Lord crown,
-- and whether they are the lord / the commissioner (the old lord, who can't be
-- crowned) / the caller. Never a user_id, a ledger note, a seat or a card.
--
-- Read-only and security definer: it reads casino_wallets / casino_ledger itself,
-- so their RLS (own row only, no writes) stays exactly as it was.
--
--   peak         greatest(current balance, max ledger balance_after)
--   biggest_win  the largest amount a single slots / video poker / blackjack /
--                race payout won ON TOP of its stake (casino_feed_net, the feed's
--                rule). Welcome gifts, refills, refunds and hold'em cash-outs
--                (a stack, not a win) don't count. 0 = never won.
--   progress     balance / 1,000,000 as a percent, capped at 100.
--
-- Additive and re-runnable: create or replace function + grants only.

create or replace function public.casino_leaderboard()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with lord as (select l.user_id from public.casino_lord l),
  boss as (select distinct t.user_id from public.teams t where t.commissioner is true and t.user_id is not null),
  wins as (
    select c.user_id, max(public.casino_feed_net(c)) as best
      from public.casino_ledger c
     where c.delta > 0 and c.game in ('slots', 'poker', 'blackjack', 'race')
       and not coalesce(c.note->>'refund' = 'true', false)
     group by c.user_id),
  peaks as (select c.user_id, max(c.balance_after) as peak from public.casino_ledger c group by c.user_id),
  rows as (
    select w.user_id, w.balance, w.broke_grants,
           greatest(w.balance, coalesce(p.peak, 0)) as peak,
           greatest(coalesce(x.best, 0), 0) as best,
           public.casino_name(w.user_id) as name,
           (select t.team_id from public.teams t
             where t.user_id = w.user_id and not coalesce(t.is_exhibition, false) order by t.team_id limit 1) as team_id
      from public.casino_wallets w
      left join peaks p on p.user_id = w.user_id
      left join wins x on x.user_id = w.user_id)
  select jsonb_build_object(
    'lord_at', 1000000,
    'lord', public.casino_lord_view(auth.uid()),
    'players', coalesce(jsonb_agg(jsonb_build_object(
        'rank', r.rk, 'team_id', r.team_id, 'name', r.name, 'balance', r.balance, 'peak', r.peak,
        'broke', r.broke_grants, 'biggest_win', r.best,
        'progress', least(100, round(r.balance * 100.0 / 1000000, 2)),
        'is_lord', exists (select 1 from lord where lord.user_id = r.user_id),
        'commissioner', exists (select 1 from boss where boss.user_id = r.user_id),
        'is_me', auth.uid() is not null and r.user_id = auth.uid())
      order by r.rk, r.name), '[]'::jsonb))
  from (select rows.*, rank() over (order by balance desc) as rk from rows) r;
$$;

revoke execute on function public.casino_leaderboard() from public;
grant execute on function public.casino_leaderboard() to anon, authenticated;
