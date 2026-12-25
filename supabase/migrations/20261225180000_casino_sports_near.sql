-- The Mac's readers went quick (live prices every 3 seconds) while anybody was anywhere in the casino, a slot machine included.
-- Now only while somebody is on the Sports tab (docs/casino.md, "What a call costs"). The same three functions, one line each.
CREATE OR REPLACE FUNCTION public.casino_sports_state()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; c public.casino_sports_cfg; t timestamptz := clock_timestamp();
begin
  u := public.casino_require_loser();
  -- somebody is on the Sports tab: the Mac's readers go quick while they are (casino_cash_push and casino_mkt_push, 'near')
  insert into public.casino_sports_beat as b (part, at) values ('page', t) on conflict (part) do update set at = excluded.at where b.at < t - interval '30 seconds';
  select * into c from public.casino_sports_cfg where id;
  return jsonb_build_object('now', t, 'enabled', c.enabled, 'max_payout', c.max_payout, 'max_open', c.max_open,
    'balance', (select w.balance from public.casino_wallets w where w.user_id = u),
    -- next_at: the league's next game we know of, so an empty board can say when
    'leagues', (select jsonb_agg(jsonb_build_object('key', l.key, 'label', l.label, 'next_at', (select min(g.start_at)
                    from public.casino_sports_games g where g.league = l.key and g.status = 'pre' and g.start_at > t)) order by l.sort)
                  from public.casino_sports_leagues l where l.active),
    'games', case when c.enabled then coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'league', g.league,
        'start_at', g.start_at, 'title', g.title, 'home', g.home, 'away', g.away, 'home_abbr', g.home_abbr, 'away_abbr', g.away_abbr,
        'lines_at', g.lines_at,
        'spread', case when g.spread_home is not null then jsonb_build_object('line', g.spread_home, 'home', g.spread_home_px, 'away', g.spread_away_px) end,
        'total', case when g.total is not null then jsonb_build_object('line', g.total, 'over', g.over_px, 'under', g.under_px) end,
        'ml', case when g.ml_home is not null then jsonb_build_object('home', g.ml_home, 'away', g.ml_away) end)
        order by g.start_at, g.id)
      from public.casino_sports_games x cross join lateral public.casino_sports_priced(x) g
     where x.start_at > t and (g.spread_home is not null or g.total is not null or g.ml_home is not null)
       and public.casino_sports_open(x, t)), '[]'::jsonb) else '[]'::jsonb end,
    'live_on', c.live_enabled, 'live', case when c.enabled then public.casino_sports_live_games(t) else '[]'::jsonb end,
    'open', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.id desc)
      from public.casino_sports_tickets k where k.user_id = u and k.status = 'open'
       and not exists (select 1 from public.casino_future_bets f where f.ticket_id = k.id)), '[]'::jsonb),
    'settled', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.settled_at desc, k.id desc)
      from (select x.id, x.settled_at from public.casino_sports_tickets x where x.user_id = u and x.status <> 'open'
               and not exists (select 1 from public.casino_future_bets f where f.ticket_id = x.id)
             order by x.settled_at desc, x.id desc limit 20) k), '[]'::jsonb),
    'futures', public.casino_future_tickets(u));
end $function$;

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
    'near', exists (select 1 from public.casino_sports_beat where part = 'page' and at > t - interval '2 minutes'),   -- anybody on the Sports tab: the reader slows down when not
    'asks', (select count(*) from public.casino_cash_asks where decided_at is null and asked_at > t - interval '45 seconds'),
    'want', coalesce((select jsonb_agg(jsonb_build_object('g', x.game_id::text, 'm', x.market, 'p', x.pick, 'l', x.line, 'league', x.league, 'day', x.day,
        'start', x.start_at, 'home_id', x.home_id, 'away_id', x.away_id)) from (
      select distinct l.game_id, l.market, l.pick, l.line, gm.league, gm.day, gm.start_at, gm.home_id, gm.away_id
        from public.casino_sports_tickets k join public.casino_sports_legs l on l.ticket_id = k.id join public.casino_sports_games gm on gm.id = l.game_id
       where k.status = 'open' and l.result is null and gm.status in ('pre', 'in') and gm.result_since is null) x), '[]'));
end $function$;

CREATE OR REPLACE FUNCTION public.casino_mkt_push(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c public.casino_mkt_cfg; now_ timestamptz := clock_timestamp(); t timestamptz; e jsonb; m public.casino_mkt_markets; pr public.casino_mkt_prices;
  b numeric; a numeric; mid_ numeric; hold timestamptz; ref_ numeric; ref_at_ timestamptz; n int := 0; err text; x record; v numeric;
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_mkt')) then return jsonb_build_object('busy', true); end if;
  select * into c from public.casino_mkt_cfg where id;
  insert into public.casino_mkt_beat as z (part, at, note) values ('feed', now_, left(p->>'note', 200)) on conflict (part) do update set at = excluded.at, note = coalesce(excluded.note, z.note);

  for e in select * from jsonb_array_elements(coalesce(p->'catalog', '[]')) loop
    begin
      insert into public.casino_mkt_events as z (id, title, cat, rank, one) values (e->>'event', e->>'title', e->>'cat', coalesce((e->>'rank')::numeric, 0), coalesce((e->>'one')::boolean, false))
        on conflict (id) do update set title = excluded.title, cat = excluded.cat, rank = excluded.rank, one = excluded.one where (z.title, z.cat, z.rank, z.one) is distinct from (excluded.title, excluded.cat, excluded.rank, excluded.one);
      insert into public.casino_mkt_markets as z (id, event_id, cond, token, question, label, side0, side1, rule, ends, starts, ord)
        values (e->>'id', e->>'event', e->>'cond', e->>'token', e->>'question', coalesce(e->>'label', ''), e->>'side0', e->>'side1', e->>'rule', (e->>'ends')::timestamptz, (e->>'starts')::timestamptz, coalesce((e->>'order')::int, 0))
        on conflict (id) do update set event_id = excluded.event_id, question = excluded.question, label = excluded.label, rule = excluded.rule, ends = excluded.ends, starts = excluded.starts, ord = excluded.ord
          -- the same id has to stay the same question with the same sides; anything else is not ours to rename
          where z.cond = excluded.cond and z.token = excluded.token and z.side0 = excluded.side0 and z.side1 = excluded.side1;
      if not found then err := left(e->>'id' || ': not the question it was', 200); update public.casino_mkt_markets set off = true where id = e->>'id' and not off; end if;
      n := n + 1;
    exception when others then err := left(e->>'id' || ': ' || sqlerrm, 200);
    end;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p->'prices', '[]')) loop
    begin
      t := now_ - make_interval(secs => greatest(0, coalesce((e->>'age')::numeric, 0)) / 1000.0); b := (e->>'bid')::numeric; a := (e->>'ask')::numeric;
      select * into pr from public.casino_mkt_prices where market_id = e->>'id';
      continue when pr.at > t;
      mid_ := case when b is not null and a is not null and a > b then (a + b) / 2 end;
      -- a jump since the last price we had, however long ago, is news somebody may have read first
      ref_ := pr.ref; ref_at_ := pr.ref_at; hold := pr.hold_until;
      if mid_ is not null then
        if ref_ is not null and (abs(mid_ - ref_) >= c.jump
             or (abs(mid_ - ref_) >= 0.02 and greatest(least(mid_, 1 - mid_), least(ref_, 1 - ref_)) >= 1.6 * least(mid_, 1 - mid_, ref_, 1 - ref_))) then
          hold := t + make_interval(mins => c.hold_minutes); ref_ := mid_; ref_at_ := t;
        elsif ref_ is null or ref_at_ < t - interval '10 minutes' then ref_ := mid_; ref_at_ := t;
        end if;
      end if;
      insert into public.casino_mkt_prices as z (market_id, at, bid, ask, listed, shut, ref, ref_at, hold_until)
        values (e->>'id', t, b, a, coalesce((e->>'listed')::boolean, true), left(e->>'shut', 60), ref_, ref_at_, hold)
        on conflict (market_id) do update set at = excluded.at, bid = excluded.bid, ask = excluded.ask, listed = excluded.listed, shut = excluded.shut,
          ref = excluded.ref, ref_at = excluded.ref_at, hold_until = excluded.hold_until;
      n := n + 1;
    exception when others then err := left(e->>'id' || ': ' || sqlerrm, 200);
    end;
  end loop;
  -- what open tickets count for: their cost, less when their chances fell. An empty side of the book is a price of nothing.
  if jsonb_array_length(coalesce(p->'prices', '[]')) > 0 then
    update public.casino_mkt_tickets k set worth = w.worth
      from (select k2.id, case when s.mid < 0.03 then 0 else least(k2.stake, floor(k2.stake * s.mid / k2.mid))::bigint end as worth
              from public.casino_mkt_tickets k2 join public.casino_mkt_prices q on q.market_id = k2.market_id
              cross join lateral (select case when q.bid is null and q.ask <= 0.05 then q.ask / 2 when q.ask is null and q.bid >= 0.95 then (1 + q.bid) / 2
                                              when q.ask - q.bid <= 0.10 then (q.bid + q.ask) / 2 end as m0) z
              cross join lateral (select case k2.side when 0 then z.m0 else 1 - z.m0 end as mid) s
             where k2.status = 'open' and s.mid is not null) w
     where k.id = w.id and k.worth is distinct from w.worth;
  end if;

  for e in select * from jsonb_array_elements(coalesce(p->'results', '[]')) loop
    begin
      select * into m from public.casino_mkt_markets where id = e->>'id' for update;
      continue when m.id is null;
      v := (e->>'value')::numeric;
      if e->>'state' = 'missing' or m.cond is distinct from e->>'cond' or m.token is distinct from e->>'token' then
        if m.result_ok_at is null then update public.casino_mkt_markets set gone_at = coalesce(gone_at, now_) where id = m.id; end if;
      elsif e->>'state' = 'final' and v between 0 and 1 then
        if m.result_ok_at is not null then
          if v is distinct from m.result then update public.casino_mkt_markets set corrected = jsonb_build_object('value', v, 'at', now_) where id = m.id and corrected is null; end if;
        elsif m.result_since is null or m.result is distinct from v then update public.casino_mkt_markets set result = v, result_since = now_, gone_at = null, state = null where id = m.id;
        elsif now_ >= m.result_since + make_interval(mins => c.confirm_minutes) then update public.casino_mkt_markets set result_ok_at = now_ where id = m.id;
        end if;
      elsif e->>'state' in ('open', 'proposed', 'disputed') and m.result_ok_at is null then
        update public.casino_mkt_markets set result = null, result_since = null, gone_at = null, state = nullif(e->>'state', 'open'), ends = coalesce((e->>'ends')::timestamptz, ends)
         where id = m.id and (result_since is not null or gone_at is not null or state is distinct from nullif(e->>'state', 'open') or ends is distinct from coalesce((e->>'ends')::timestamptz, ends));
      end if;
      n := n + 1;
    exception when others then err := left(e->>'id' || ': ' || sqlerrm, 200);
    end;
  end loop;

  for x in select key, value from jsonb_each_text(coalesce(p->'done', '{}')) loop
    if x.key in ('catalog', 'results') then
      insert into public.casino_mkt_beat as z (part, at, note) values (x.key, now_, left(x.value, 200)) on conflict (part) do update set at = excluded.at, note = excluded.note;
    end if;
  end loop;
  -- long over and nobody ever bet it: keep the row, drop the page of rules
  if (p->'done') ? 'catalog' then
    update public.casino_mkt_markets z set rule = '' where z.rule <> '' and z.ends < now_ - interval '30 days' and not exists (select 1 from public.casino_mkt_prices q where q.market_id = z.id and q.at > now_ - interval '1 day')
      and not exists (select 1 from public.casino_mkt_tickets k where k.market_id = z.id);
  end if;

  perform public.casino_mkt_decide();
  perform public.casino_mkt_settle();
  return jsonb_build_object('n', n, 'error', err, 'on', c.enabled,
    'watching', exists (select 1 from public.casino_mkt_beat where part = 'page' and at > now_ - interval '3 minutes'),
    'near', exists (select 1 from public.casino_sports_beat where part = 'page' and at > now_ - interval '2 minutes'),
    -- bets waiting: read these books again, `wait` ms from now
    'asks', coalesce((select jsonb_agg(jsonb_build_object('id', m2.id, 'token', m2.token, 'wait', greatest(0, round(1000 * (extract(epoch from q.asked_at - now_) + c.delay))))) from public.casino_mkt_asks q
               join public.casino_mkt_markets m2 on m2.id = q.market_id where q.decided_at is null and q.asked_at > now_ - interval '45 seconds'), '[]'::jsonb),
    'hot', coalesce((select jsonb_agg(z.j) from (select jsonb_build_object('id', m3.id, 'token', m3.token) as j from public.casino_mkt_hot h
               join public.casino_mkt_markets m3 on (h.key = 'e:' || m3.event_id or h.key = 'm:' || m3.id) join public.casino_mkt_prices q3 on q3.market_id = m3.id
              where h.until > now_ and q3.at > now_ - interval '1 day' order by h.until desc, q3.at limit 150) z), '[]'::jsonb),
    'held', case when p->>'want' = 'held' then coalesce((select jsonb_agg(jsonb_build_object('id', m4.id, 'cond', m4.cond, 'token', m4.token)) from public.casino_mkt_markets m4
               where m4.result_ok_at is null and exists (select 1 from public.casino_mkt_tickets k4 where k4.market_id = m4.id and k4.status = 'open')), '[]'::jsonb) end);
end $function$;

