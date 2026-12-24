-- The Sportsbook keeps itself fresh and mends itself (Charlie, 2026-12-23: "always perfectly up to date and live ...
-- maintained on its own in code ... self healing if needed"). docs/casino.md "The Sportsbook" has it in words.
--   * Reads: up to 8 scoreboard days a minute instead of 3. Every minute while a game is on or about to start, 2 minutes
--     within 3 hours of a start, 5 for today and tomorrow, 15 further out. NBA and college basketball look 5 days ahead.
--   * lines_at is when a game's lines were last read; that, not the score read, decides whether a line may be bet.
--   * A read that fails is tried again after 1, 2, 4, 8, 15 minutes, every other time on ESPN's second host (same JSON).
--     A board whose games or lines all vanish at once is a changed feed, not news: the last good data stays, and ages out.
--   * A game that left its scoreboard day (moved, postponed) is read by its own id until it's found again.
--   * casino_sports_heal(): safe to call any time, any number of times. Stuck lock, missing job rows, a stopped minute
--     tick, bets waiting to settle. The Mac's uptime watchdog calls it; no model, no person.
--   * casino_sports_health()->'problems' is what's left for a person after all that.
-- Additive: new columns, one new table, functions replaced. Nothing is dropped or deleted.

alter table public.casino_sports_games add column if not exists lines_at timestamptz;   -- last read that carried this game's lines
alter table public.casino_sports_games add column if not exists score_at timestamptz;   -- when the score last changed
alter table public.casino_sports_games add column if not exists live_at  timestamptz;   -- last fast score read, when there is one
alter table public.casino_sports_games add column if not exists chased_at timestamptz;  -- last asked for by its own id
alter table public.casino_sports_feed  add column if not exists fails int not null default 0;     -- bad reads in a row
alter table public.casino_sports_feed  add column if not exists bad   int not null default 0;     -- games in the last read we couldn't parse
alter table public.casino_sports_feed  add column if not exists lined int not null default 0;     -- games in the last read with a line
update public.casino_sports_games set lines_at = read_at where lines_at is null and status = 'pre';
update public.casino_sports_cfg set per_tick = 8, confirm_minutes = 3 where id;
update public.casino_sports_leagues set days = 5 where key in ('nba', 'cbb') and days < 5;

-- When each part last ran. The minute tick writes these; casino_sports_heal() steps in when they stop.
create table if not exists public.casino_sports_beat (part text primary key, at timestamptz not null, note text);
alter table public.casino_sports_beat enable row level security;
revoke all on public.casino_sports_beat from public, anon, authenticated;
grant select on public.casino_sports_beat to service_role;

-- ---------------------------------------------------------------- the feed

-- One scoreboard day -> the games table: how many games it wrote, couldn't read, and had a line for.
create or replace function public.casino_sports_apply_board(p_league text, p_day date, p_body jsonb, p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.casino_sports_cfg; ev jsonb; comp jsonb; h jsonb; a jsonb; o jsonb; g public.casino_sports_games;
  n int := 0; bad int := 0; lined int := 0; lost jsonb := '[]'; newer boolean; gid bigint; st text; nm text; sc_h int; sc_a int; t timestamptz; swap boolean;
  sp numeric; sp2 numeric; sp_h int; sp_a int; tot numeric; tot2 numeric; px_o int; px_u int; ml_h int; ml_a int; x int;
begin
  select * into c from public.casino_sports_cfg where id;
  for ev in select * from jsonb_array_elements(p_body->'events') loop
    begin
      gid := (ev->>'id')::bigint; t := (ev->>'date')::timestamptz; comp := ev #> '{competitions,0}';
      h := null; a := null;
      select s into h from jsonb_array_elements(comp->'competitors') s where s->>'homeAway' = 'home' limit 1;
      select s into a from jsonb_array_elements(comp->'competitors') s where s->>'homeAway' = 'away' limit 1;
      if gid is null or t is null or h #>> '{team,id}' is null or a #>> '{team,id}' is null then bad := bad + 1; continue; end if;

      nm := upper(coalesce(ev #>> '{status,type,name}', ''));
      sc_h := case when h->>'score' ~ '^\d{1,3}$' then (h->>'score')::int end;
      sc_a := case when a->>'score' ~ '^\d{1,3}$' then (a->>'score')::int end;
      st := case
        when nm in ('STATUS_POSTPONED', 'STATUS_CANCELED', 'STATUS_CANCELLED') then 'off'
        when nm like 'STATUS_FINAL%' and coalesce((ev #>> '{status,type,completed}')::boolean, false)
             and sc_h is not null and sc_a is not null then 'final'
        when ev #>> '{status,type,state}' = 'pre' then 'pre'
        else 'in' end;                                   -- started, or something we won't take bets on or pay

      -- Lines, only before the game. Both sides of a market have to agree with each other or it isn't offered.
      sp := null; sp_h := null; sp_a := null; tot := null; px_o := null; px_u := null; ml_h := null; ml_a := null;
      o := comp #> '{odds,0}';
      if st = 'pre' and jsonb_typeof(o) = 'object' then
        if o #>> '{pointSpread,home,close,line}' is not null or o #>> '{pointSpread,away,close,line}' is not null then
          sp  := public.casino_sports_num(o #>> '{pointSpread,home,close,line}');
          sp2 := public.casino_sports_num(o #>> '{pointSpread,away,close,line}');
          if sp is distinct from -sp2 then sp := null; end if;
        else
          sp := public.casino_sports_num(o->>'spread');  -- the home side's number, no prices with it
        end if;
        sp_h := public.casino_sports_price(o #>> '{pointSpread,home,close,odds}', -110);
        sp_a := public.casino_sports_price(o #>> '{pointSpread,away,close,odds}', -110);
        if o #>> '{total,over,close,line}' is not null or o #>> '{total,under,close,line}' is not null then
          tot  := public.casino_sports_num(o #>> '{total,over,close,line}');
          tot2 := public.casino_sports_num(o #>> '{total,under,close,line}');
          if tot is distinct from tot2 then tot := null; end if;
        else
          tot := public.casino_sports_num(o->>'overUnder');
        end if;
        px_o := public.casino_sports_price(o #>> '{total,over,close,odds}', -110);
        px_u := public.casino_sports_price(o #>> '{total,under,close,odds}', -110);
        ml_h := public.casino_sports_price(o #>> '{moneyline,home,close,odds}', null);
        ml_a := public.casino_sports_price(o #>> '{moneyline,away,close,odds}', null);
      end if;
      if sp is null or sp * 2 <> trunc(sp * 2) or sp_h is null or sp_a is null then sp := null; sp_h := null; sp_a := null; end if;
      if tot is null or tot <= 0 or tot * 2 <> trunc(tot * 2) or px_o is null or px_u is null then tot := null; px_o := null; px_u := null; end if;
      if ml_h is null or ml_a is null then ml_h := null; ml_a := null; end if;
      -- Two prices that would let someone bet both sides and always win are a typo, not an offer.
      if public.casino_sports_chance(sp_h) + public.casino_sports_chance(sp_a) < 1 then sp := null; sp_h := null; sp_a := null; end if;
      if public.casino_sports_chance(px_o) + public.casino_sports_chance(px_u) < 1 then tot := null; px_o := null; px_u := null; end if;
      if public.casino_sports_chance(ml_h) + public.casino_sports_chance(ml_a) < 1 then ml_h := null; ml_a := null; end if;

      select * into g from public.casino_sports_games where id = gid for no key update;   -- a bet's foreign key check never waits on this

      -- ESPN sometimes swaps home and away at a neutral site. Our first read decides who is "home" for good.
      swap := g.id is not null and g.home_id = a #>> '{team,id}' and g.away_id = h #>> '{team,id}';
      if swap then
        ev := jsonb_build_object('h', a, 'a', h); h := ev->'h'; a := ev->'a';
        x := sc_h; sc_h := sc_a; sc_a := x;
        sp := -sp; x := sp_h; sp_h := sp_a; sp_a := x;
        x := ml_h; ml_h := ml_a; ml_a := x;
      end if;

      if st = 'pre' and (sp is not null or tot is not null or ml_h is not null) then lined := lined + 1;
      elsif st = 'pre' and g.lines_at is not null and (g.spread_home is not null or g.total is not null or g.ml_home is not null) then
        lost := lost || to_jsonb(g);
      end if;
      -- a fast score read (live_at) newer than this one keeps its score
      newer := g.status = 'in' and st = 'in' and g.live_at > p_now;

      if g.id is null then
        insert into public.casino_sports_games (id, league, day, start_at, home_id, away_id, home, away, read_at)
        values (gid, p_league, p_day, t, h #>> '{team,id}', a #>> '{team,id}', '', '', p_now) returning * into g;
      elsif g.result_ok_at is not null then
        if g.status = 'final' then
          -- Paid on this one already. A different final is flagged for a person; nothing is taken back.
          if st = 'off' or (st = 'final' and (sc_h, sc_a) is distinct from (g.home_score, g.away_score)) then
            update public.casino_sports_games
               set corrected = jsonb_build_object('status', st, 'home', sc_h, 'away', sc_a),
                   corrected_at = coalesce(corrected_at, p_now), read_at = p_now where id = gid;
          elsif st = 'final' then
            update public.casino_sports_games set corrected = null, corrected_at = null, read_at = p_now where id = gid;
          end if;
          n := n + 1; continue;
        elsif st = 'off' then
          update public.casino_sports_games set read_at = p_now where id = gid;
          n := n + 1; continue;
        end if;                                          -- called off, now rescheduled: an ordinary game again
      end if;

      update public.casino_sports_games set
        league = p_league, day = p_day, start_at = t,
        start_ok = coalesce((comp->>'timeValid')::boolean, true) and coalesce((ev->>'timeValid')::boolean, true),
        status = st, detail = case when newer then g.detail else left(comp #>> '{status,type,shortDetail}', 60) end,
        title = left(nullif(comp #>> '{notes,0,headline}', ''), 90),
        home_id = h #>> '{team,id}', away_id = a #>> '{team,id}',
        home = left(coalesce(h #>> '{team,shortDisplayName}', h #>> '{team,displayName}', 'Home'), 40),
        away = left(coalesce(a #>> '{team,shortDisplayName}', a #>> '{team,displayName}', 'Away'), 40),
        home_abbr = left(h #>> '{team,abbreviation}', 6), away_abbr = left(a #>> '{team,abbreviation}', 6),
        home_score = case when newer then g.home_score when st in ('in', 'final') then sc_h end,
        away_score = case when newer then g.away_score when st in ('in', 'final') then sc_a end,
        score_at = case when newer or st not in ('in', 'final') or (g.home_score, g.away_score) is not distinct from (sc_h, sc_a) then g.score_at else p_now end,
        lines_at = case when st = 'pre' then p_now else g.lines_at end,
        spread_home = sp, spread_home_px = sp_h, spread_away_px = sp_a, total = tot, over_px = px_o, under_px = px_u,
        ml_home = ml_h, ml_away = ml_a, read_at = p_now,
        result_since = case when st not in ('final', 'off') then null
                            when g.result_since is not null and g.status = st
                                 and (st = 'off' or (g.home_score, g.away_score) is not distinct from (sc_h, sc_a)) then g.result_since
                            else p_now end,
        result_ok_at = case when st in ('final', 'off') and g.result_since is not null and g.status = st
                                 and (st = 'off' or (g.home_score, g.away_score) is not distinct from (sc_h, sc_a))
                                 and p_now >= g.result_since + make_interval(mins => c.confirm_minutes) then p_now end,
        corrected = null, corrected_at = null
       where id = gid;
      n := n + 1;
    exception when others then
      bad := bad + 1;
      raise warning 'casino_sports_apply(% %): %', p_league, ev->>'id', sqlerrm;   -- one bad event never stops the board
    end;
  end loop;
  -- One game losing its line is news and it's hidden at once. Three or more games and not one line left on the board
  -- is ESPN changing the page: put the last good lines back with their own age, so they run out like any old line.
  if jsonb_array_length(lost) >= 3 and lined = 0 then
    update public.casino_sports_games t set spread_home = o.spread_home, spread_home_px = o.spread_home_px, spread_away_px = o.spread_away_px,
        total = o.total, over_px = o.over_px, under_px = o.under_px, ml_home = o.ml_home, ml_away = o.ml_away, lines_at = o.lines_at
      from jsonb_populate_recordset(null::public.casino_sports_games, lost) o where t.id = o.id and t.status = 'pre';
    return jsonb_build_object('n', n, 'bad', bad, 'lined', 0, 'why', 'every line vanished at once');
  end if;
  return jsonb_build_object('n', n, 'bad', bad, 'lined', lined);
end $$;

create or replace function public.casino_sports_apply(p_league text, p_day date, p_body jsonb, p_now timestamptz default now())
returns int language sql security definer set search_path = public as $$
  select (public.casino_sports_apply_board(p_league, p_day, p_body, p_now)->>'n')::int;
$$;

-- Which scoreboard days to read now, most overdue first.
create or replace function public.casino_sports_due(p_now timestamptz default now())
returns table (league text, day date, params text, path text) language sql stable security definer set search_path = public as $$
  with t as (select (p_now at time zone 'America/New_York')::date as today),
  days as (
    select l.key as league, (t.today + n) as day from public.casino_sports_leagues l, t, generate_series(0, l.days) n where l.active
    union
    -- a late game still going after midnight Eastern
    select g.league, g.day from public.casino_sports_games g join public.casino_sports_leagues l on l.key = g.league and l.active
     where g.status in ('pre', 'in') and g.start_at between p_now - interval '8 hours' and p_now
    union
    -- a ticket still waiting on a game, whatever day that was
    select g.league, g.day from public.casino_sports_legs s join public.casino_sports_games g on g.id = s.game_id where s.result is null
    union
    -- two days of looking back for a corrected final
    select g.league, g.day from public.casino_sports_legs s join public.casino_sports_games g on g.id = s.game_id
     where s.graded_at > p_now - interval '2 days'),
  w as (
    select d.league, d.day, f.fetched_at, make_interval(mins => case
        when f.fails > 0 then least(15, power(2, least(f.fails, 5) - 1))::int               -- 1, 2, 4, 8, 15
        when b.going or b.soon then 1
        when b.today then 2
        when b.waiting then 10
        when d.day < t.today then 120
        when coalesce(f.events, 0) = 0 then case when d.day <= t.today + 1 then 30 else 60 end
        when d.day <= t.today + 1 then 5
        else 15 end) as every
      from days d cross join t left join public.casino_sports_feed f on f.league = d.league and f.day = d.day
      cross join lateral (select
          coalesce(bool_or(g.status in ('pre', 'in') and g.start_at between p_now - interval '8 hours' and p_now
                           or g.status in ('final', 'off') and g.result_ok_at is null and g.result_since > p_now - interval '1 hour'), false) as going,
          coalesce(bool_or(g.status = 'pre' and g.start_at between p_now and p_now + interval '15 minutes'), false) as soon,
          coalesce(bool_or(g.status = 'pre' and g.start_at between p_now and p_now + interval '3 hours'), false) as today,
          coalesce(bool_or(g.start_at <= p_now and exists (select 1 from public.casino_sports_legs s where s.game_id = g.id and s.result is null)), false) as waiting
        from public.casino_sports_games g where g.league = d.league and g.day = d.day) b)
  select w.league, w.day, l.params, l.path from w join public.casino_sports_leagues l on l.key = w.league
   where w.fetched_at is null or p_now >= w.fetched_at + w.every - interval '15 seconds'
   order by case when w.every <= interval '2 minutes' then 0 else 1 end,
            extract(epoch from p_now - coalesce(w.fetched_at, p_now - interval '10 days')) / extract(epoch from w.every) desc, w.day, l.sort
   limit (select c.per_tick from public.casino_sports_cfg c where c.id);
$$;

-- Read the web, then write: at most p_max scoreboard days and 2 lost games, p_ms per page, none started after p_budget_ms.
-- All the web reads come first, so what a read found is committed within a moment and a bet can't slip in on a game we
-- already know has started. Answers how many games it wrote, or -1 when another read holds the lock.
create or replace function public.casino_sports_read(p_max int, p_ms int, p_budget_ms int)
returns int language plpgsql security definer set search_path = public as $$
declare r record; res record; body jsonb; why text; j jsonb; k int; n int := 0; got jsonb := '[]'; t0 timestamptz := clock_timestamp();
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_sports_feed')) then return -1; end if;
  -- Switched off with nothing riding: no reads at all.
  if not (select enabled from public.casino_sports_cfg where id)
     and not exists (select 1 from public.casino_sports_tickets where status = 'open') then return 0; end if;
  begin perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', p_ms::text); exception when others then null; end;
  for r in
    select * from (
      (select 1 as pri, d.league, d.day, d.path, null::bigint as game, coalesce(f.fails, 0) as fails, coalesce(f.events, 0) as had,
              '/scoreboard?limit=400' || d.params || '&dates=' || to_char(d.day, 'YYYYMMDD') as page
         from public.casino_sports_due() d left join public.casino_sports_feed f on f.league = d.league and f.day = d.day limit p_max)
      union all
      -- a game someone has money on that was missing from its day's last good board: moved or postponed. Ask for it by id.
      (select 2, g.league, g.day, l.path, g.id, 0, 0, '/scoreboard/' || g.id
         from public.casino_sports_games g join public.casino_sports_leagues l on l.key = g.league
         join public.casino_sports_feed f on f.league = g.league and f.day = g.day
        where g.read_at < f.ok_at and coalesce(g.chased_at, '-infinity') < now() - interval '10 minutes' and g.result_ok_at is null
          and exists (select 1 from public.casino_sports_legs s where s.game_id = g.id and s.result is null)
        order by g.chased_at nulls first limit 2)) x order by pri
  loop
    exit when clock_timestamp() > t0 + make_interval(secs => p_budget_ms / 1000.0);
    body := null; why := null;
    begin
      -- the second host serves the same scoreboard; every other retry asks it
      select h.status, h.content into res from extensions.http_get('https://' || case when r.fails % 2 = 1 then 'site.web.api' else 'site.api' end
        || '.espn.com/apis/site/v2/sports/' || r.path || r.page) h;
      if res.status is distinct from 200 then why := 'http ' || coalesce(res.status::text, 'nothing');
      else
        body := res.content::jsonb;
        if r.game is not null then body := jsonb_build_object('events', jsonb_build_array(body)); end if;
        if jsonb_typeof(body->'events') is distinct from 'array' then why := 'no events list';
        elsif r.game is null and r.had >= 2 and jsonb_array_length(body->'events') = 0 and r.fails < 6 then why := 'the whole board vanished'; end if;
      end if;
    exception when others then why := left(sqlerrm, 120);
    end;
    got := got || jsonb_build_object('league', r.league, 'day', r.day, 'game', r.game, 'why', why, 'at', clock_timestamp(),
                                     'body', case when why is null then jsonb_build_object('events', body->'events') end);
  end loop;
  for r in select * from jsonb_to_recordset(got) x(league text, day date, game bigint, why text, at timestamptz, body jsonb) loop
    if r.game is not null then
      if r.why is null and r.body #>> '{events,0,id}' = r.game::text then
        n := n + public.casino_sports_apply(r.league, ((r.body #>> '{events,0,date}')::timestamptz at time zone 'America/New_York')::date, r.body, r.at);
      end if;
      update public.casino_sports_games set chased_at = r.at where id = r.game;
      continue;
    end if;
    k := 0; why := r.why; j := '{}';
    if why is null then
      begin
        j := public.casino_sports_apply_board(r.league, r.day, r.body, r.at);
      exception when others then j := jsonb_build_object('n', 0, 'why', left(sqlerrm, 120));   -- the other boards still count
      end;
      k := (j->>'n')::int; n := n + k; why := j->>'why';
      if why is null and k = 0 and jsonb_array_length(r.body->'events') > 0 then why := 'not one game could be read'; end if;
    end if;
    insert into public.casino_sports_feed as f (league, day, fetched_at, ok_at, events, error, fails, bad, lined)
    values (r.league, r.day, r.at, case when why is null then r.at end, k, why, case when why is null then 0 else 1 end,
            coalesce((j->>'bad')::int, 0), coalesce((j->>'lined')::int, 0))
    on conflict (league, day) do update set fetched_at = excluded.fetched_at, ok_at = coalesce(excluded.ok_at, f.ok_at),
      events = case when excluded.error is null then excluded.events else f.events end, error = excluded.error,
      fails = case when excluded.error is null then 0 else f.fails + 1 end, bad = excluded.bad,
      lined = case when excluded.error is null then excluded.lined else f.lined end;
  end loop;
  return n;
end $$;

create or replace function public.casino_sports_feed_tick()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  n := public.casino_sports_read((select per_tick from public.casino_sports_cfg where id), 6000, 20000);
  if n < 0 then return 0; end if;
  insert into public.casino_sports_beat as b (part, at) values ('tick', clock_timestamp()) on conflict (part) do update set at = excluded.at;
  -- a final this read confirmed pays now, not a minute from now
  begin perform public.casino_sports_settle(); exception when others then raise warning 'casino_sports_settle: %', sqlerrm; end;
  return n;
end $$;

-- ---------------------------------------------------------------- betting

-- Can this game be bet at this moment? The clock is the server's; the pool's own live feed (all_games) closes a
-- college game that kicked off early even before our next read of it. Close to the start a line has to be fresher.
create or replace function public.casino_sports_open(g public.casino_sports_games, p_now timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select g.status = 'pre' and g.start_ok and g.start_at > p_now
     and g.lines_at > p_now - make_interval(mins => (select case when g.start_at < p_now + interval '3 hours' then least(15, c.stale_minutes) else c.stale_minutes end
                                                       from public.casino_sports_cfg c where c.id))
     and exists (select 1 from public.casino_sports_leagues l where l.key = g.league and l.active)
     and not exists (select 1 from public.all_games a where a."GameId" = g.id
                        and coalesce(nullif(lower(a."Status"), ''), 'scheduled') <> 'scheduled');
$$;

-- Everything the tab shows. Only ever the caller's own tickets.
create or replace function public.casino_sports_state()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; c public.casino_sports_cfg; t timestamptz := clock_timestamp();
begin
  u := public.casino_require_loser();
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
      from public.casino_sports_games g
     where g.start_at > t and (g.spread_home is not null or g.total is not null or g.ml_home is not null)
       and public.casino_sports_open(g, t)), '[]'::jsonb) else '[]'::jsonb end,
    -- being played, or over within the last three hours
    'live', case when c.enabled then coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'league', g.league, 'start_at', g.start_at,
        'title', g.title, 'home', g.home, 'away', g.away, 'home_abbr', g.home_abbr, 'away_abbr', g.away_abbr, 'status', g.status,
        'home_score', g.home_score, 'away_score', g.away_score, 'detail', g.detail, 'seen', greatest(g.read_at, g.live_at))
        order by (g.status = 'final'), g.start_at, g.id)
      from public.casino_sports_games g join public.casino_sports_leagues l on l.key = g.league and l.active
     where g.home_score is not null and (g.status = 'in' and g.start_at > t - interval '8 hours'
        or g.status = 'final' and g.result_since > t - interval '3 hours')), '[]'::jsonb) else '[]'::jsonb end,
    'open', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.id desc)
      from public.casino_sports_tickets k where k.user_id = u and k.status = 'open'), '[]'::jsonb),
    'settled', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.settled_at desc, k.id desc)
      from (select x.id, x.settled_at from public.casino_sports_tickets x where x.user_id = u and x.status <> 'open'
             order by x.settled_at desc, x.id desc limit 20) k), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- settling

create or replace function public.casino_sports_settle(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public as $$
declare r record; tk public.casino_sports_tickets; prices int[]; lost boolean; waiting boolean; amt bigint; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_sports_settle')) then return 0; end if;
  insert into public.casino_sports_beat as b (part, at) values ('settle', clock_timestamp()) on conflict (part) do update set at = excluded.at;

  -- 1. Grade the legs, game by game, so one broken game can't hold up another. Only results read twice (result_ok_at),
  -- and only between the two teams the bet was on.
  for r in select distinct s.game_id as id from public.casino_sports_legs s join public.casino_sports_games g on g.id = s.game_id
            where s.result is null and g.result_ok_at is not null and g.home_id = s.home_id and g.away_id = s.away_id loop
    begin
      update public.casino_sports_legs s set
          result = case when g.status = 'off' then 'void' else public.casino_sports_grade(s.market, s.pick, s.line, g.home_score, g.away_score) end,
          home_score = g.home_score, away_score = g.away_score, graded_at = p_now
        from public.casino_sports_games g
       where g.id = r.id and s.game_id = r.id and s.result is null and g.result_ok_at is not null
         and g.home_id = s.home_id and g.away_id = s.away_id;
    exception when others then
      raise warning 'casino_sports_settle game %: %', r.id, sqlerrm;
    end;
  end loop;
  -- No result in the window: refund. Not while our own reads are failing (then the watchdog speaks up instead),
  -- and not while a final is waiting for its second read.
  update public.casino_sports_legs s set result = 'void', graded_at = p_now
    from public.casino_sports_games g, public.casino_sports_cfg c
   where g.id = s.game_id and c.id and s.result is null and s.kickoff + make_interval(hours => c.void_hours) <= p_now
     and (g.result_since is null or g.read_at < p_now - interval '1 hour'     -- read once, then gone from the board
          or g.home_id <> s.home_id or g.away_id <> s.away_id)
     and exists (select 1 from public.casino_sports_feed f where f.league = g.league and f.day = g.day and f.ok_at > p_now - interval '1 hour');

  -- 2. Close the tickets that are decided. The status flips once, in the same transaction as the money.
  for r in select t.id from public.casino_sports_tickets t where t.status = 'open'
             and exists (select 1 from public.casino_sports_legs s where s.ticket_id = t.id and s.result is not null)
            order by t.id loop
    begin
      select * into tk from public.casino_sports_tickets where id = r.id and status = 'open' for update;
      continue when tk.id is null;
      select coalesce(bool_or(s.result = 'lose'), false), bool_or(s.result is null),
             coalesce(array_agg(s.price order by s.game_id) filter (where s.result = 'win'), '{}')
        into lost, waiting, prices from public.casino_sports_legs s where s.ticket_id = tk.id;
      if lost then
        update public.casino_sports_tickets set status = 'lost', settled_at = p_now where id = tk.id;
      elsif waiting then
        continue;
      elsif cardinality(prices) = 0 then                 -- every leg pushed or was called off
        update public.casino_sports_tickets set status = 'refunded', payout = stake, settled_at = p_now where id = tk.id;
        perform public.casino_apply(tk.user_id, 'sportsbook', tk.stake, jsonb_build_object('ticket', tk.id, 'stake', tk.stake, 'refund', true));
      else
        amt := public.casino_sports_payout(tk.stake, prices);
        update public.casino_sports_tickets set status = 'won', payout = amt, settled_at = p_now where id = tk.id;
        perform public.casino_apply(tk.user_id, 'sportsbook', amt, jsonb_build_object('ticket', tk.id, 'stake', tk.stake));
      end if;
      n := n + 1;
    exception when others then
      raise warning 'casino_sports_settle ticket %: %', r.id, sqlerrm;     -- the rest still settle; health reports this one
    end;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- watching and mending

-- What the uptime watchdog reads (service role). problems: what a person has to look at, in words; empty when all is well.
create or replace function public.casino_sports_health(p_now timestamptz default now())
returns jsonb language sql stable security definer set search_path = public as $$
  with h as (select c.enabled,
    (select count(*) from public.casino_sports_tickets where status = 'open') as open,
    (select count(distinct s.ticket_id) from public.casino_sports_legs s join public.casino_sports_tickets t on t.id = s.ticket_id
      where t.status = 'open' and s.result is null and s.kickoff + make_interval(hours => c.overdue_hours) <= p_now)
    -- decided ten minutes ago and still open: the payout itself is failing
    + (select count(*) from public.casino_sports_tickets t where t.status = 'open' and (
         exists (select 1 from public.casino_sports_legs s where s.ticket_id = t.id and s.result = 'lose' and s.graded_at <= p_now - interval '10 minutes')
         or not exists (select 1 from public.casino_sports_legs s where s.ticket_id = t.id and (s.result is null or s.graded_at > p_now - interval '10 minutes')))) as overdue,
    (select round(extract(epoch from p_now - max(f.ok_at)) / 60) from public.casino_sports_feed f) as feed_ok_minutes,
    (select round(extract(epoch from p_now - b.at) / 60) from public.casino_sports_beat b where b.part = 'tick') as tick_minutes,
    -- finals ESPN changed after we paid, that would have graded a bet differently
    coalesce((select jsonb_agg(x) from (
        select g.id as game, g.away || ' at ' || g.home as name, g.away_score || '-' || g.home_score as paid_on, g.corrected,
               count(*) as bets, jsonb_agg(distinct s.ticket_id) as tickets
          from public.casino_sports_games g join public.casino_sports_legs s on s.game_id = g.id
         where g.corrected_at > p_now - interval '7 days' and s.result is not null
           and s.result is distinct from case when g.corrected->>'status' = 'off' then 'void' else
               public.casino_sports_grade(s.market, s.pick, s.line, (g.corrected->>'home')::int, (g.corrected->>'away')::int) end
         group by g.id) x), '[]'::jsonb) as corrected,
    (select jsonb_agg(jsonb_build_object('league', l.key, 'label', l.label, 'board', n.board, 'soon', n.soon, 'soon_open', n.soon_open, 'live', n.live, 'next_at', n.next_at) order by l.sort)
       from public.casino_sports_leagues l cross join lateral (select
         count(*) filter (where o.open) as board,
         count(*) filter (where g.status = 'pre' and g.start_ok and g.start_at between p_now + interval '20 minutes' and p_now + interval '4 hours') as soon,
         count(*) filter (where o.open and g.start_at <= p_now + interval '4 hours') as soon_open,
         count(*) filter (where g.status = 'in' and g.start_at > p_now - interval '8 hours') as live,
         min(g.start_at) filter (where g.status = 'pre' and g.start_at > p_now) as next_at
         from public.casino_sports_games g cross join lateral (select public.casino_sports_open(g, p_now)
              and (g.spread_home is not null or g.total is not null or g.ml_home is not null) as open) o
        where g.league = l.key and g.start_at > p_now - interval '8 hours') n where l.active) as leagues,
    (select jsonb_agg(jsonb_build_object('league', f.league, 'day', f.day, 'fails', f.fails, 'error', f.error) order by f.fails desc)
       from public.casino_sports_feed f where f.fails > 0 and f.fetched_at > p_now - interval '1 day') as failing
    from public.casino_sports_cfg c where c.id)
  select to_jsonb(h) || jsonb_build_object('problems', to_jsonb(array_remove(array[
      case when h.overdue > 0 then h.overdue || ' bets waiting too long to settle' end,
      case when (h.enabled or h.open > 0) and coalesce(h.feed_ok_minutes, 9999) > 60 then 'no good ESPN read for ' || coalesce(h.feed_ok_minutes::text, '?') || ' minutes'
           || coalesce(' (' || (h.failing #>> '{0,error}') || ')', '') end,
      case when (h.enabled or h.open > 0) and coalesce(h.tick_minutes, 9999) > 30 then 'the database''s own minute job stopped ' || coalesce(h.tick_minutes::text, '?') || ' minutes ago' end,
      -- a day that has failed for over an hour while the rest reads fine
      case when h.enabled then (select string_agg((x->>'league') || ' ' || (x->>'day') || ' unreadable: ' || (x->>'error'), '; ')
        from jsonb_array_elements(coalesce(h.failing, '[]')) x where (x->>'fails')::int >= 9) end,
      -- games about to start and not one line on offer. College basketball has many small games nobody posts a line for.
      case when h.enabled then (select string_agg((x->>'label') || ': ' || (x->>'soon') || ' games in the next 4 hours and no lines', '; ')
        from jsonb_array_elements(h.leagues) x where (x->>'soon_open')::int = 0 and (x->>'soon')::int >= case x->>'league' when 'cbb' then 10 else 2 end) end
    ], null)))
    from h;
$$;

-- Mend what code can mend. Safe any time, any number of times: every step checks first, money still only moves in
-- casino_sports_settle(). The Mac calls it; it also stands in for the minute tick when that has stopped.
create or replace function public.casino_sports_heal()
returns jsonb language plpgsql security definer set search_path = public as $$
declare did text[] := '{}'; r record; n int; late boolean; over boolean; h jsonb;
begin
  -- 1. A read or a settle that has held its lock for 5 minutes is hung: end that one session, its work rolls back.
  for r in select distinct a.pid from pg_locks l join pg_stat_activity a on a.pid = l.pid
            where l.locktype = 'advisory' and l.granted and l.database = (select oid from pg_database where datname = current_database())
              and ((l.classid::bigint << 32) | l.objid::bigint) in (hashtext('casino_sports_feed'), hashtext('casino_sports_settle'))
              and a.pid <> pg_backend_pid() and a.xact_start < clock_timestamp() - interval '5 minutes' loop
    begin
      if pg_terminate_backend(r.pid) then did := did || 'ended a hung read'::text; perform pg_sleep(0.2); end if;
    exception when others then did := did || ('could not end a hung read: ' || sqlerrm);
    end;
  end loop;

  -- 2. The two job rows the minute tick looks up.
  if to_regclass('cron.job') is not null then
    for r in select * from (values ('casino-sports-settle', 'select public.casino_sports_settle()'),
                                   ('casino-sports-feed', 'select public.casino_sports_feed_tick()')) x(job, cmd) loop
      begin
        execute 'select count(*) from cron.job where jobname = $1 and command = $2' into n using r.job, r.cmd;
        if n = 0 then
          execute 'select cron.schedule($1, ''* * * * *'', $2)' using r.job, r.cmd;
          execute 'select cron.alter_job(jobid, active := false) from cron.job where jobname = $1' using r.job;
          did := did || ('put back the job ' || r.job);
        end if;
      exception when others then did := did || ('could not check the job ' || r.job || ': ' || sqlerrm);
      end;
    end loop;
  end if;

  -- 3. Bets overdue: forget the wait and read those days, and those games by id, again now.
  h := public.casino_sports_health(); over := (h->>'overdue')::int > 0;
  if over and coalesce((select b.at from public.casino_sports_beat b where b.part = 'reread'), '-infinity') < now() - interval '10 minutes' then
    update public.casino_sports_feed f set fetched_at = now() - interval '1 day' where exists (select 1 from public.casino_sports_legs s
      join public.casino_sports_games g on g.id = s.game_id where g.league = f.league and g.day = f.day and s.result is null and g.start_at < now());
    update public.casino_sports_games g set chased_at = null where g.chased_at is not null
      and exists (select 1 from public.casino_sports_legs s where s.game_id = g.id and s.result is null);
    insert into public.casino_sports_beat as b (part, at) values ('reread', clock_timestamp()) on conflict (part) do update set at = excluded.at;
    did := did || 'read the overdue games again'::text;
  end if;

  -- 4. The minute tick is late: do its work here. Small and quick, this runs inside a web request.
  late := coalesce((select b.at from public.casino_sports_beat b where b.part = 'tick'), '-infinity') < clock_timestamp() - interval '150 seconds';
  if late or over then
    n := public.casino_sports_read(4, 2000, 3000);
    if n > 0 then did := did || ('read ' || n || ' games'); end if;
    n := public.casino_sports_settle();
    if n > 0 then did := did || ('settled ' || n || ' bets'); end if;
    h := public.casino_sports_health();
  end if;
  insert into public.casino_sports_beat as b (part, at, note) values ('heal', clock_timestamp(), nullif(array_to_string(did, '; '), ''))
    on conflict (part) do update set at = excluded.at, note = coalesce(excluded.note, b.note);
  return jsonb_build_object('did', to_jsonb(did), 'health', h);
end $$;

-- ---------------------------------------------------------------- who may call what
revoke execute on function public.casino_sports_apply_board(text, date, jsonb, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_apply(text, date, jsonb, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_due(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_read(int, int, int) from public, anon, authenticated;
revoke execute on function public.casino_sports_feed_tick() from public, anon, authenticated;
revoke execute on function public.casino_sports_open(public.casino_sports_games, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_settle(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_health(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_heal() from public, anon, authenticated;
revoke execute on function public.casino_sports_state() from public, anon;
grant execute on function public.casino_sports_health(timestamptz) to service_role;
grant execute on function public.casino_sports_heal() to service_role;
grant execute on function public.casino_sports_state() to authenticated;
