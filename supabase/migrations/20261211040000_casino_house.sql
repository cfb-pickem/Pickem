-- Picky's Losers Casino: the house (Picky) on the Leaderboard (Charlie, 2026-12-11).
--
-- Picky's chip balance = every chip players lost minus every chip they won, across
-- all games. Read from the ledger, never from wallets: the 10,000 welcome gifts
-- ('welcome'), the 1,000 Chuck P refills ('broke') and test-staged moves ('test')
-- are not play, so they don't count.
--
--   net = -(sum of every other ledger delta) - chips still out (live seats' riding
--         + open solo rounds' bets), so a stake that hasn't settled yet is still the
--         player's, not the house's. Can be negative.
--
-- Hold'em: player-vs-player pots move between seats and there is no rake, so they
-- cancel to zero here; only chips won from / lost to Picky's bots (house money)
-- move the number.
--
-- casino_house() is internal (EXECUTE revoked from the API roles; the service key
-- Picky reads with keeps it). casino_leaderboard() now carries it as 'house':
-- {net, by_game}. Additive and re-runnable: create or replace + grants only.

create or replace function public.casino_house()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with g as (
    select c.game, -sum(c.delta) as net
      from public.casino_ledger c
     where c.game not in ('welcome', 'broke', 'test')
     group by c.game),
  out as (
    select coalesce((select sum(s.riding) from public.casino_seats s where s.left_at is null), 0)
         + coalesce((select sum(r.bet) from public.casino_rounds r where r.status = 'open'), 0) as chips)
  select jsonb_build_object(
    'net', coalesce((select sum(net) from g), 0) - (select chips from out),
    'by_game', coalesce((select jsonb_object_agg(game, net) from g), '{}'::jsonb));
$$;

revoke execute on function public.casino_house() from public, anon, authenticated;
grant execute on function public.casino_house() to service_role;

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
    'house', public.casino_house(),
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
