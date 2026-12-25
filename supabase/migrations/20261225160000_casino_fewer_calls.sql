-- Fewer, cheaper casino calls (docs/casino.md, "What a call costs"): on 2026-12-25 the database was using its disk at
-- 468 a second with 250 free, nearly all of it memory swapping, and the casino's timers were most of the calls.
-- Nothing about money changes.

-- Everything a casino page reads in the background, in one request (js/casino/pulse.js). An open lobby used to ask
-- eight separate things on eight timers, about one request every two seconds a player. Each read is the same function
-- under the caller's own login, and one that fails says so without taking the others down.
create or replace function public.casino_pulse(p jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare out_ jsonb := '{}'; v jsonb; f text; path_ text := coalesce(current_setting('request.path', true), '');
  m text; d text; h text; c text;
begin
  -- the ones that write go last, so their locks are held the shortest
  foreach f in array array['casino_status', 'casino_jackpots_view', 'casino_feed', 'casino_table_diamonds', 'casino_bowls', 'casino_offers', 'casino_here'] loop
    continue when not coalesce(p, '{}') ? f;
    begin
      if path_ <> '' then perform set_config('request.path', '/rpc/' || f, true); end if;   -- casino_door() goes by the name
      v := case f when 'casino_status' then public.casino_status() when 'casino_jackpots_view' then public.casino_jackpots_view()
        when 'casino_feed' then public.casino_feed() when 'casino_table_diamonds' then public.casino_table_diamonds()
        when 'casino_bowls' then public.casino_bowls() when 'casino_offers' then public.casino_offers()
        when 'casino_here' then public.casino_here(coalesce(p #>> '{casino_here,p_game}', 'lobby')) end;
      out_ := out_ || jsonb_build_object(f, jsonb_build_object('data', v));
    exception when others then
      get stacked diagnostics m = message_text, d = pg_exception_detail, h = pg_exception_hint, c = returned_sqlstate;
      out_ := out_ || jsonb_build_object(f, jsonb_build_object('error', jsonb_build_object('message', m, 'details', d, 'hint', h, 'code', c)));
    end;
  end loop;
  if path_ <> '' then perform set_config('request.path', path_, true); end if;
  return out_;
end $$;
revoke all on function public.casino_pulse(jsonb) from public, anon;
grant execute on function public.casino_pulse(jsonb) to authenticated;

-- The Leaderboard, same answer in a hundredth of the time.
CREATE OR REPLACE FUNCTION public.casino_leaderboard()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with lord as (select l.user_id from public.casino_lord l where l.active),
  boss as (select distinct t.user_id from public.teams t where t.commissioner is true and t.user_id is not null),
  -- casino_feed_net() word for word, but blackjack and racing add up a hand's earlier rows in one pass over the ledger:
  -- asked row by row, that was 4 seconds a call
  hands as (
    select c.user_id, c.delta, c.note,
           case when c.game = 'blackjack' then c.note->>'table' else c.note->>'table_id' end as tbl,
           case when c.game = 'blackjack' then c.note->>'hand' else c.note->>'race_no' end as hand,
           sum(c.delta) over (partition by c.user_id, c.game,
               case when c.game = 'blackjack' then c.note->>'table' else c.note->>'table_id' end,
               case when c.game = 'blackjack' then c.note->>'hand' else c.note->>'race_no' end
             order by c.id rows between unbounded preceding and 1 preceding) as before
      from public.casino_ledger c where c.game in ('blackjack', 'race')),
  wins as (
    select z.user_id, max(z.net) as best from (
      select c.user_id, public.casino_feed_net(c) as net
        from public.casino_ledger c
       where c.delta > 0 and c.game in ('slots', 'poker') and not coalesce(c.note->>'refund' = 'true', false)
      union all
      select h.user_id, h.delta + case when h.tbl is null or h.hand is null then 0 else coalesce(h.before, 0) end
        from hands h where h.delta > 0 and not coalesce(h.note->>'refund' = 'true', false)) z
     group by z.user_id),
  peaks as (select c.user_id, max(c.balance_after) as peak from public.casino_ledger c group by c.user_id),
  plays as (
    select c.user_id, jsonb_build_object(
        'blackjack', count(distinct case when c.game = 'blackjack' then (c.note->>'table') || ':' || (c.note->>'hand') end),
        'slots', count(*) filter (where c.game = 'slots'),
        'poker', count(*) filter (where c.game = 'poker' and coalesce(c.note->>'what', 'deal') = 'deal'),
        'holdem', count(distinct case when c.game = 'holdem' then coalesce(c.note->>'table', c.id::text) end),
        'race', count(distinct case when c.game = 'race' then (c.note->>'table_id') || ':' || (c.note->>'race_no') end)) as n
      from public.casino_ledger c
     where c.delta < 0 and c.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')
     group by c.user_id),
  rows as (
    select w.user_id, public.casino_total(w.user_id) as balance, w.broke_grants,
           greatest(w.balance, coalesce(p.peak, 0)) as peak,
           greatest(coalesce(x.best, 0), 0) as best,
           coalesce(pl.n, '{"blackjack": 0, "slots": 0, "poker": 0, "holdem": 0, "race": 0}'::jsonb) as plays,
           public.casino_name(w.user_id) as name,
           (select t.team_id from public.teams t
             where t.user_id = w.user_id and not coalesce(t.is_exhibition, false) order by t.team_id limit 1) as team_id
      from public.casino_wallets w
      left join peaks p on p.user_id = w.user_id
      left join wins x on x.user_id = w.user_id
      left join plays pl on pl.user_id = w.user_id)
  select jsonb_build_object(
    'lord_at', 1000000,
    'diamond_at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'lord', public.casino_lord_view(auth.uid()),
    'house', public.casino_house(),
    'players', coalesce(jsonb_agg(jsonb_build_object(
        'rank', r.rk, 'team_id', r.team_id, 'name', r.name, 'balance', r.balance, 'peak', r.peak,
        'broke', r.broke_grants, 'biggest_win', r.best,
        'progress', least(100, round(r.balance * 100.0 / 1000000, 2)),
        'is_lord', exists (select 1 from lord where lord.user_id = r.user_id),
        'commissioner', exists (select 1 from boss where boss.user_id = r.user_id),
        'diamond', public.casino_is_diamond(r.user_id),
        'tier', public.casino_tier(r.user_id)->>'key',
        'plays', r.plays,
        'is_me', auth.uid() is not null and r.user_id = auth.uid())
      order by r.rk, r.name), '[]'::jsonb))
  from (select rows.*, rank() over (order by balance desc) as rk from rows) r;
$function$;

-- Same function as 20261225000000 plus 'near'.
CREATE OR REPLACE FUNCTION public.casino_cash_push(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e jsonb; g public.casino_sports_games; n int := 0; err text; t timestamptz := clock_timestamp();
begin
  for e in select * from jsonb_array_elements(coalesce(p->'rows', '[]')) loop
    begin
      select * into g from public.casino_sports_games where id = (e->>'g')::bigint;
      continue when g.id is null or e->>'home_id' is distinct from g.home_id;
      insert into public.casino_cash_prices as q (game_id, market, pick, line, at, win, safe, why, home_score, away_score)
      values (g.id, e->>'m', e->>'p', coalesce((e->>'l')::numeric, 0), t - make_interval(secs => greatest(0, (e->>'age')::numeric) / 1000.0),
              (e->>'win')::numeric, (e->>'safe')::numeric, left(e->>'why', 60), (e->>'home')::int, (e->>'away')::int)
      on conflict (game_id, market, pick, line) do update set at = excluded.at, win = excluded.win, safe = excluded.safe, why = excluded.why,
        home_score = coalesce(excluded.home_score, q.home_score), away_score = coalesce(excluded.away_score, q.away_score);   -- a score is kept: it was played
      n := n + 1;
    exception when others then err := left(sqlerrm, 200);                 -- one bad row never stops the rest
    end;
  end loop;
  insert into public.casino_cash_start (ticket_id, game_id, edge)
  select k.id, l.game_id, case when q.at > k.placed_at + interval '3 minutes' then 1        -- nobody was reading when it was placed
           else greatest(1, public.casino_cash_leg(public.casino_cash_odds(l.price), q.win - c.price_tol, q.safe - c.price_tol)) end
    from public.casino_sports_cfg c, public.casino_sports_tickets k
    join public.casino_sports_legs l on l.ticket_id = k.id
    join public.casino_cash_prices q on q.game_id = l.game_id and q.market = l.market and q.pick = l.pick and q.line = coalesce(l.line, 0)
   where c.id and k.status = 'open' and l.result is null and k.placed_at < l.kickoff and q.at >= k.placed_at and q.at < l.kickoff + interval '2 minutes' and q.win is not null
  on conflict do nothing;
  insert into public.casino_sports_beat as b (part, at, note) values ('cash', t, n || ' lines') on conflict (part) do update set at = excluded.at, note = excluded.note
    where b.at < t - interval '20 seconds';
  perform public.casino_cash_decide();
  return jsonb_build_object('n', n, 'error', err, 'on', (select enabled from public.casino_cash_cfg where id),
    'near', exists (select 1 from public.casino_presence where seen_at > t - interval '3 minutes'),   -- anybody in the casino: the reader slows down when not
    'asks', (select count(*) from public.casino_cash_asks where decided_at is null and asked_at > t - interval '45 seconds'),
    'want', coalesce((select jsonb_agg(jsonb_build_object('g', x.game_id::text, 'm', x.market, 'p', x.pick, 'l', x.line, 'league', x.league, 'day', x.day,
        'start', x.start_at, 'home_id', x.home_id, 'away_id', x.away_id)) from (
      select distinct l.game_id, l.market, l.pick, l.line, gm.league, gm.day, gm.start_at, gm.home_id, gm.away_id
        from public.casino_sports_tickets k join public.casino_sports_legs l on l.ticket_id = k.id join public.casino_sports_games gm on gm.id = l.game_id
       where k.status = 'open' and l.result is null and gm.status in ('pre', 'in') and gm.result_since is null) x), '[]'));
end $function$;
