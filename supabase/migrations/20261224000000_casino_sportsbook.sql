-- The Sportsbook (Charlie, 2026-12-23: "Add sports betting to Picky's casino"). Play money only.
--
-- docs/casino.md "The Sportsbook" has the rules in words. In short:
--   * Lines, prices, scores: ESPN's free scoreboard, read by a pg_cron step (casino_sports_feed_tick), never by a page.
--   * casino_sports_bet() stores the line and price at placement. A quote that moved, or a game that closed,
--     takes no money and hands the new quote back. Pregame only, one leg per game, 1 to 6 legs.
--   * Money moves only through casino_take_bet / casino_apply, ledger game 'sportsbook', at most one debit and one
--     credit per ticket (unique index). Diamond, room, bowl and promo win bonuses don't know this game: it pays the
--     posted price, nothing more, nothing less.
--   * casino_sports_settle() pays on a final read twice, minutes apart. Pushes and called-off games drop out of a
--     parlay or refund a single. A final corrected after that is flagged, never clawed back.
--   * Open tickets are money riding (casino_riding), so VIP, the Lord, reloads and the house card all count them.
--   * Off switch: update casino_sports_cfg set enabled = false (tools/casino/sportsbook.sh off). Open tickets still settle.
-- It never reads picks, and of the pool's tables only all_games."Status", to close a game the site already shows as started.

create table if not exists public.casino_sports_cfg (
  id              boolean primary key default true check (id),
  enabled         boolean not null default false,
  stale_minutes   int not null default 45,        -- a line older than this is hidden and can't be bet
  confirm_minutes int not null default 4,         -- a final has to read the same again at least this much later
  void_hours      int not null default 48,        -- no result this long after kickoff: the leg is refunded
  overdue_hours   int not null default 8,         -- the watchdog speaks up after this
  max_payout      bigint not null default 1000000,-- the most one ticket can return, stake included
  max_open        int not null default 20,        -- open tickets per player
  per_tick        int not null default 3          -- scoreboard reads per minute
);
insert into public.casino_sports_cfg (id) values (true) on conflict (id) do nothing;

create table if not exists public.casino_sports_leagues (
  key    text primary key,
  label  text not null,
  path   text not null,          -- .../sports/<path>/scoreboard
  params text not null default '',
  days   int not null,           -- how far ahead the board looks
  sort   int not null,
  active boolean not null default true
);
insert into public.casino_sports_leagues (key, label, path, params, days, sort) values
  ('cfb', 'College football',   'football/college-football',            '&groups=80', 14, 1),
  ('nfl', 'NFL',                'football/nfl',                         '',            8, 2),
  ('nba', 'NBA',                'basketball/nba',                       '',            1, 3),
  ('cbb', 'College basketball', 'basketball/mens-college-basketball',   '&groups=50',  1, 4)
on conflict (key) do nothing;

-- One row per league and scoreboard day (Eastern, ESPN's calendar): when it was last read.
create table if not exists public.casino_sports_feed (
  league     text not null references public.casino_sports_leagues(key),
  day        date not null,
  fetched_at timestamptz not null,
  ok_at      timestamptz,
  events     int not null default 0,
  error      text,
  primary key (league, day)
);

create table if not exists public.casino_sports_games (
  id           bigint primary key,       -- ESPN's event id
  league       text not null references public.casino_sports_leagues(key),
  day          date not null,
  start_at     timestamptz not null,
  start_ok     boolean not null default true,   -- false: kickoff time still to be announced
  status       text not null default 'pre' check (status in ('pre', 'in', 'final', 'off')),
  detail       text,
  title        text,                     -- the bowl, the round
  home_id      text not null, away_id text not null,
  home         text not null, away text not null,
  home_abbr    text, away_abbr text,
  home_score   int, away_score int,
  spread_home  numeric,                  -- home side's line: -3.5 = the home team gives 3.5
  spread_home_px int, spread_away_px int,
  total        numeric, over_px int, under_px int,
  ml_home      int, ml_away int,
  read_at      timestamptz not null,     -- the last read of this game, and of its lines
  result_since timestamptz,              -- the first read of the current final / called-off result
  result_ok_at timestamptz,              -- the second read agreed: safe to pay
  corrected    jsonb,                    -- a different final after that
  corrected_at timestamptz
);
create index if not exists casino_sports_games_start on public.casino_sports_games (start_at);
create index if not exists casino_sports_games_day on public.casino_sports_games (league, day);

create table if not exists public.casino_sports_tickets (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        uuid not null,              -- the page's id for this slip: a double tap is one ticket
  stake      bigint not null check (stake > 0),
  pays       bigint not null,            -- what it returns if every leg wins, stake included
  status     text not null default 'open' check (status in ('open', 'won', 'lost', 'refunded')),
  payout     bigint not null default 0,
  placed_at  timestamptz not null default now(),
  settled_at timestamptz,
  unique (user_id, key)
);
create index if not exists casino_sports_tickets_user on public.casino_sports_tickets (user_id, id desc);
create index if not exists casino_sports_tickets_open on public.casino_sports_tickets (id) where status = 'open';

create table if not exists public.casino_sports_legs (
  ticket_id  bigint not null references public.casino_sports_tickets(id) on delete cascade,
  game_id    bigint not null references public.casino_sports_games(id),
  market     text not null check (market in ('spread', 'ml', 'total')),
  pick       text not null check (pick in ('home', 'away', 'over', 'under')),
  line       numeric,                    -- from the picked side: +3.5 / -3.5 / the total; null for a moneyline
  price      int not null check (abs(price) >= 100),
  kickoff    timestamptz not null,
  home_id    text not null, away_id text not null,
  result     text check (result in ('win', 'lose', 'push', 'void')),
  home_score int, away_score int,
  graded_at  timestamptz,
  primary key (ticket_id, game_id)       -- different games only
);
create index if not exists casino_sports_legs_game on public.casino_sports_legs (game_id);
create index if not exists casino_sports_legs_open on public.casino_sports_legs (kickoff) where result is null;

do $$ declare t text; begin
  foreach t in array array['casino_sports_cfg', 'casino_sports_leagues', 'casino_sports_feed', 'casino_sports_games',
                           'casino_sports_tickets', 'casino_sports_legs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to service_role', t);
  end loop;
end $$;
revoke all on sequence public.casino_sports_tickets_id_seq from public, anon, authenticated;

-- Belt and braces: the ledger itself refuses a second debit or a second credit for one ticket.
create unique index if not exists casino_ledger_sports_once on public.casino_ledger ((note->>'ticket'), (delta > 0))
  where game = 'sportsbook';

-- ---------------------------------------------------------------- the arithmetic

-- THE ROUNDING RULE, written once: a ticket returns its stake times the exact decimal odds of the legs that won,
-- rounded DOWN to a whole Picky Buck. Exact integer math, no floating point. js/casino/sportsLogic.js mirrors it.
create or replace function public.casino_sports_payout(p_stake bigint, p_prices int[])
returns bigint language plpgsql immutable set search_path = public as $$
declare num numeric := p_stake; den numeric := 1; p int;
begin
  foreach p in array coalesce(p_prices, '{}') loop
    if p > 0 then num := num * (100 + p); den := den * 100;      -- +150: 2.5 times
    else num := num * (100 - p); den := den * (-p); end if;      -- -110: 210/110 times
  end loop;
  return div(num, den)::bigint;
end $$;

create or replace function public.casino_sports_grade(p_market text, p_pick text, p_line numeric, p_home int, p_away int)
returns text language sql immutable set search_path = public as $$
  select case when d is null then null when d > 0 then 'win' when d < 0 then 'lose' else 'push' end
    from (select case p_market
      when 'spread' then case p_pick when 'home' then p_home - p_away + p_line else p_away - p_home + p_line end
      when 'ml'     then case p_pick when 'home' then p_home - p_away else p_away - p_home end
      when 'total'  then case p_pick when 'over' then p_home + p_away - p_line else p_line - p_home - p_away end
    end as d) x;
$$;

-- "+7", "-3.5", "o45.5", "PK" -> number. Anything else ("OFF") is null.
create or replace function public.casino_sports_num(p text)
returns numeric language sql immutable set search_path = public as $$
  select case when upper(trim(p)) in ('PK', 'PICK', 'EVEN') then 0
              when trim(p) ~* '^[ou]?[+-]?\d{1,3}(\.\d)?$' then regexp_replace(trim(p), '^[ouOU]', '')::numeric end;
$$;

-- "-110", "+150", "EVEN" -> American price. Missing -> the fallback. "OFF" or nonsense -> null (no bet).
create or replace function public.casino_sports_price(p text, p_missing int)
returns int language sql immutable set search_path = public as $$
  select case when p is null or trim(p) = '' then p_missing
              when upper(trim(p)) in ('EVEN', 'EV') then 100
              when trim(p) ~ '^[+-]?\d{3,5}$' and abs(trim(p)::int) >= 100 then trim(p)::int end;
$$;

-- The chance a price implies: -110 is 110/210, +150 is 100/250.
create or replace function public.casino_sports_chance(p int)
returns numeric language sql immutable set search_path = public as $$
  select case when p > 0 then 100.0 / (100 + p) else -p / (100.0 - p) end;
$$;

-- ---------------------------------------------------------------- the feed

-- One scoreboard day -> the games table. Pure SQL on a given body, so the tests feed it recorded and made-up boards.
create or replace function public.casino_sports_apply(p_league text, p_day date, p_body jsonb, p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public as $$
declare
  c public.casino_sports_cfg; ev jsonb; comp jsonb; h jsonb; a jsonb; o jsonb; g public.casino_sports_games;
  n int := 0; gid bigint; st text; nm text; sc_h int; sc_a int; t timestamptz; swap boolean;
  sp numeric; sp2 numeric; sp_h int; sp_a int; tot numeric; tot2 numeric; px_o int; px_u int; ml_h int; ml_a int; x int;
begin
  select * into c from public.casino_sports_cfg where id;
  for ev in select * from jsonb_array_elements(p_body->'events') loop
    begin
      gid := (ev->>'id')::bigint; t := (ev->>'date')::timestamptz; comp := ev #> '{competitions,0}';
      h := null; a := null;
      select s into h from jsonb_array_elements(comp->'competitors') s where s->>'homeAway' = 'home' limit 1;
      select s into a from jsonb_array_elements(comp->'competitors') s where s->>'homeAway' = 'away' limit 1;
      if gid is null or t is null or h #>> '{team,id}' is null or a #>> '{team,id}' is null then continue; end if;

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
        status = st, detail = left(comp #>> '{status,type,shortDetail}', 60),
        title = left(nullif(comp #>> '{notes,0,headline}', ''), 90),
        home_id = h #>> '{team,id}', away_id = a #>> '{team,id}',
        home = left(coalesce(h #>> '{team,shortDisplayName}', h #>> '{team,displayName}', 'Home'), 40),
        away = left(coalesce(a #>> '{team,shortDisplayName}', a #>> '{team,displayName}', 'Away'), 40),
        home_abbr = left(h #>> '{team,abbreviation}', 6), away_abbr = left(a #>> '{team,abbreviation}', 6),
        home_score = case when st in ('in', 'final') then sc_h end, away_score = case when st in ('in', 'final') then sc_a end,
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
      raise warning 'casino_sports_apply(% %): %', p_league, ev->>'id', sqlerrm;   -- one bad event never stops the board
    end;
  end loop;
  return n;
end $$;

-- Which scoreboard days to read now, most overdue first. Quick around kickoffs and live tickets, slow far out.
create or replace function public.casino_sports_due(p_now timestamptz default now())
returns table (league text, day date, params text, path text) language sql stable security definer set search_path = public as $$
  with t as (select (p_now at time zone 'America/New_York')::date as today),
  days as (
    select l.key as league, (t.today + n) as day from public.casino_sports_leagues l, t, generate_series(0, l.days) n where l.active
    union
    -- a ticket still waiting on a game, whatever day that was
    select g.league, g.day from public.casino_sports_legs s join public.casino_sports_games g on g.id = s.game_id where s.result is null
    union
    -- two days of looking back for a corrected final
    select g.league, g.day from public.casino_sports_legs s join public.casino_sports_games g on g.id = s.game_id
     where s.graded_at > p_now - interval '2 days'),
  w as (
    select d.league, d.day, f.fetched_at, make_interval(mins => case
        when exists (select 1 from public.casino_sports_legs s join public.casino_sports_games g on g.id = s.game_id
                      where g.league = d.league and g.day = d.day and s.result is null and g.start_at <= p_now) then 2
        when exists (select 1 from public.casino_sports_games g where g.league = d.league and g.day = d.day and g.status = 'pre'
                      and g.start_at between p_now - interval '30 minutes' and p_now + interval '12 minutes') then 3
        when f.error is not null then 5
        when d.day < t.today then 180
        when coalesce(f.events, 0) = 0 then 180
        when d.day <= t.today + 1 then 10
        else 30 end) as every
      from days d cross join t left join public.casino_sports_feed f on f.league = d.league and f.day = d.day)
  select w.league, w.day, l.params, l.path from w join public.casino_sports_leagues l on l.key = w.league
   where w.fetched_at is null or p_now >= w.fetched_at + w.every - interval '15 seconds'
   order by case when w.every <= interval '3 minutes' then 0 else 1 end,
            extract(epoch from p_now - coalesce(w.fetched_at, p_now - interval '10 days')) / extract(epoch from w.every) desc, w.day, l.sort
   limit (select c.per_tick from public.casino_sports_cfg c where c.id);
$$;

create or replace function public.casino_sports_feed_tick()
returns int language plpgsql security definer set search_path = public as $$
declare r record; res record; body jsonb; why text; k int; n int := 0; got jsonb := '[]';
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_sports_feed')) then return 0; end if;
  -- Switched off with nothing riding: no reads at all.
  if not (select enabled from public.casino_sports_cfg where id)
     and not exists (select 1 from public.casino_sports_tickets where status = 'open') then return 0; end if;
  begin perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '8000'); exception when others then null; end;
  -- All the web reads first, then all the writes: what a read found is committed within a moment, not after the next
  -- slow web page, so a bet can't slip in on a game we already know has started.
  for r in select * from public.casino_sports_due() loop
    body := null; why := null;
    begin
      select h.status, h.content into res from extensions.http_get('https://site.api.espn.com/apis/site/v2/sports/' || r.path
        || '/scoreboard?limit=400' || r.params || '&dates=' || to_char(r.day, 'YYYYMMDD')) h;
      if res.status <> 200 then why := 'http ' || res.status;
      else
        body := res.content::jsonb;
        if jsonb_typeof(body->'events') is distinct from 'array' then why := 'no events list'; end if;
      end if;
    exception when others then why := left(sqlerrm, 120);
    end;
    got := got || jsonb_build_object('league', r.league, 'day', r.day, 'why', why, 'at', clock_timestamp(),
                                     'body', case when why is null then jsonb_build_object('events', body->'events') end);
  end loop;
  for r in select * from jsonb_to_recordset(got) x(league text, day date, why text, at timestamptz, body jsonb) loop
    k := 0;
    if r.why is null then k := public.casino_sports_apply(r.league, r.day, r.body, r.at); n := n + k; end if;
    insert into public.casino_sports_feed as f (league, day, fetched_at, ok_at, events, error)
    values (r.league, r.day, r.at, case when r.why is null then r.at end, k, r.why)
    on conflict (league, day) do update set fetched_at = excluded.fetched_at, ok_at = coalesce(excluded.ok_at, f.ok_at),
      events = case when excluded.error is null then excluded.events else f.events end, error = excluded.error;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- betting

-- Can this game be bet at this moment? The clock is the server's; the pool's own live feed (all_games) closes a
-- college game that kicked off early even before our next read of it.
create or replace function public.casino_sports_open(g public.casino_sports_games, p_now timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select g.status = 'pre' and g.start_ok and g.start_at > p_now
     and g.read_at > p_now - make_interval(mins => (select c.stale_minutes from public.casino_sports_cfg c where c.id))
     and exists (select 1 from public.casino_sports_leagues l where l.key = g.league and l.active)
     and not exists (select 1 from public.all_games a where a."GameId" = g.id
                        and coalesce(nullif(lower(a."Status"), ''), 'scheduled') <> 'scheduled');
$$;

-- The current line and price of one side, from that side's point of view. No row: not offered.
create or replace function public.casino_sports_quote(g public.casino_sports_games, p_market text, p_pick text)
returns table (line numeric, price int) language sql immutable set search_path = public as $$
  select q.line, q.price from (values
      ('spread', 'home',  g.spread_home,  g.spread_home_px, g.spread_home is not null),
      ('spread', 'away', -g.spread_home,  g.spread_away_px, g.spread_home is not null),
      ('total',  'over',  g.total,        g.over_px,        g.total is not null),
      ('total',  'under', g.total,        g.under_px,       g.total is not null),
      ('ml',     'home',  null::numeric,  g.ml_home,        g.ml_home is not null),
      ('ml',     'away',  null::numeric,  g.ml_away,        g.ml_away is not null)
    ) q(market, pick, line, price, offered)
   where q.market = p_market and q.pick = p_pick and q.offered and q.price is not null;
$$;

create or replace function public.casino_sports_ticket_view(p_id bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'stake', t.stake, 'pays', t.pays, 'status', t.status, 'payout', t.payout,
    'placed_at', t.placed_at, 'settled_at', t.settled_at,
    'legs', (select jsonb_agg(jsonb_build_object('game', s.game_id, 'league', g.league, 'market', s.market, 'pick', s.pick,
        'line', s.line, 'price', s.price, 'result', s.result, 'home', g.home, 'away', g.away,
        'home_abbr', g.home_abbr, 'away_abbr', g.away_abbr, 'start_at', g.start_at, 'status', g.status, 'detail', g.detail,
        'home_score', coalesce(s.home_score, g.home_score), 'away_score', coalesce(s.away_score, g.away_score))
        order by s.kickoff, s.game_id)
      from public.casino_sports_legs s join public.casino_sports_games g on g.id = s.game_id where s.ticket_id = t.id))
    from public.casino_sports_tickets t where t.id = p_id;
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
    'leagues', (select jsonb_agg(jsonb_build_object('key', l.key, 'label', l.label) order by l.sort)
                  from public.casino_sports_leagues l where l.active),
    'games', case when c.enabled then coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'league', g.league,
        'start_at', g.start_at, 'title', g.title, 'home', g.home, 'away', g.away, 'home_abbr', g.home_abbr, 'away_abbr', g.away_abbr,
        'spread', case when g.spread_home is not null then jsonb_build_object('line', g.spread_home, 'home', g.spread_home_px, 'away', g.spread_away_px) end,
        'total', case when g.total is not null then jsonb_build_object('line', g.total, 'over', g.over_px, 'under', g.under_px) end,
        'ml', case when g.ml_home is not null then jsonb_build_object('home', g.ml_home, 'away', g.ml_away) end)
        order by g.start_at, g.id)
      from public.casino_sports_games g
     where g.start_at > t and (g.spread_home is not null or g.total is not null or g.ml_home is not null)
       and public.casino_sports_open(g, t)), '[]'::jsonb) else '[]'::jsonb end,
    'open', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.id desc)
      from public.casino_sports_tickets k where k.user_id = u and k.status = 'open'), '[]'::jsonb),
    'settled', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.settled_at desc, k.id desc)
      from (select x.id, x.settled_at from public.casino_sports_tickets x where x.user_id = u and x.status <> 'open'
             order by x.settled_at desc, x.id desc limit 20) k), '[]'::jsonb));
end $$;

-- The one place a ticket is written. p_legs: [{game, market, pick, line, price}], the quote the player saw.
--   {ok: true, ticket, balance}                      placed (or already placed: the same key gives the same ticket)
--   {ok: false, reason: 'changed', legs: [{game, open, line, price}]}   nothing taken; the current quotes
create or replace function public.casino_sports_place(p_uid uuid, p_legs jsonb, p_stake bigint, p_key uuid, p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.casino_sports_cfg; tid bigint; n int; leg jsonb; g public.casino_sports_games; q_line numeric; q_price int; t timestamptz;
  now_ jsonb := '[]'; keep jsonb := '[]'; same boolean := true; prices int[] := '{}'; pays_ bigint; bal bigint;
begin
  if p_key is null or p_stake is null or jsonb_typeof(p_legs) is distinct from 'array' then
    raise exception 'casino: that slip is missing something' using errcode = 'P0001';
  end if;
  n := jsonb_array_length(p_legs);
  if n < 1 or n > 6 then raise exception 'casino: a ticket takes 1 to 6 picks' using errcode = 'P0001'; end if;
  if (select count(distinct (e->>'game')::bigint) from jsonb_array_elements(p_legs) e) <> n then
    raise exception 'casino: one pick per game on a ticket' using errcode = 'P0001';
  end if;

  perform 1 from public.casino_wallets where user_id = p_uid for update;   -- one slip at a time per player
  select id into tid from public.casino_sports_tickets where user_id = p_uid and key = p_key;
  if tid is not null then
    return jsonb_build_object('ok', true, 'already', true, 'ticket', public.casino_sports_ticket_view(tid),
      'balance', (select balance from public.casino_wallets where user_id = p_uid));
  end if;

  select * into c from public.casino_sports_cfg where id;
  if not c.enabled then raise exception 'casino: the sportsbook is closed right now' using errcode = 'P0001'; end if;
  -- A bonus has to be bet within minutes; a ticket can sit for days and come back as a push. So not here.
  if exists (select 1 from public.casino_promo_offers x where x.user_id = p_uid and x.settled_at is null and x.wager_until > now()) then
    raise exception 'casino: play your bonus at the tables first. Sports bets open up when its clock runs out.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.casino_sports_tickets where user_id = p_uid and status = 'open') >= c.max_open then
    raise exception 'casino: % open tickets is the limit. Let some of them lose first.', c.max_open using errcode = 'P0001';
  end if;

  t := coalesce(p_now, clock_timestamp());                                 -- after the lock: a slow wait can't beat a kickoff
  for leg in select * from jsonb_array_elements(p_legs) loop
    g := null; q_line := null; q_price := null;
    select * into g from public.casino_sports_games where id = (leg->>'game')::bigint;
    if g.id is null or coalesce(leg->>'market', '') not in ('spread', 'ml', 'total') then
      raise exception 'casino: no such bet' using errcode = 'P0001';
    end if;
    if public.casino_sports_open(g, t) then
      select q.line, q.price into q_line, q_price from public.casino_sports_quote(g, leg->>'market', leg->>'pick') q;
    end if;
    if q_price is null then
      same := false;
      now_ := now_ || jsonb_build_object('game', g.id, 'open', false);
    else
      if q_price is distinct from (leg->>'price')::int or q_line is distinct from (leg->>'line')::numeric then same := false; end if;
      now_ := now_ || jsonb_build_object('game', g.id, 'open', true, 'line', q_line, 'price', q_price);
      prices := prices || q_price;
      -- exactly what was checked is what gets written: a feed read landing in between can't slip in another line
      keep := keep || jsonb_build_object('game', g.id, 'market', leg->>'market', 'pick', leg->>'pick', 'line', q_line,
        'price', q_price, 'kickoff', g.start_at, 'home_id', g.home_id, 'away_id', g.away_id);
    end if;
  end loop;
  if not same then return jsonb_build_object('ok', false, 'reason', 'changed', 'legs', now_); end if;

  pays_ := public.casino_sports_payout(p_stake, prices);
  if pays_ > c.max_payout then
    raise exception 'casino: one ticket pays % at most. Lower the bet.', to_char(c.max_payout, 'FM999,999,999,999') using errcode = 'P0001';
  end if;

  tid := nextval('public.casino_sports_tickets_id_seq');
  -- The house's normal bet rules: whole chips, the room's minimum and maximum, covered by the balance.
  bal := public.casino_take_bet(p_uid, 'sportsbook', p_stake, jsonb_build_object('ticket', tid, 'legs', n));
  insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at) values (tid, p_uid, p_key, p_stake, pays_, t);
  insert into public.casino_sports_legs (ticket_id, game_id, market, pick, line, price, kickoff, home_id, away_id)
  select tid, k.game, k.market, k.pick, k.line, k.price, k.kickoff, k.home_id, k.away_id
    from jsonb_to_recordset(keep) k(game bigint, market text, pick text, line numeric, price int, kickoff timestamptz, home_id text, away_id text);
  return jsonb_build_object('ok', true, 'ticket', public.casino_sports_ticket_view(tid), 'balance', bal);
end $$;

-- "..._bet": the door (casino_door) treats it as chips going down, like every other game.
create or replace function public.casino_sports_bet(p_legs jsonb, p_stake bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_sports_place(public.casino_require_loser(), p_legs, p_stake, p_key);
end $$;

-- ---------------------------------------------------------------- settling

create or replace function public.casino_sports_settle(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public as $$
declare r record; tk public.casino_sports_tickets; prices int[]; lost boolean; waiting boolean; amt bigint; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_sports_settle')) then return 0; end if;

  -- 1. Grade the legs. Only results read twice (result_ok_at), and only between the two teams the bet was on.
  update public.casino_sports_legs s set
      result = case when g.status = 'off' then 'void' else public.casino_sports_grade(s.market, s.pick, s.line, g.home_score, g.away_score) end,
      home_score = g.home_score, away_score = g.away_score, graded_at = p_now
    from public.casino_sports_games g
   where g.id = s.game_id and s.result is null and g.result_ok_at is not null
     and g.home_id = s.home_id and g.away_id = s.away_id;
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

-- For the uptime watchdog (service role): what a person has to look at.
create or replace function public.casino_sports_health(p_now timestamptz default now())
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('enabled', c.enabled,
    'open', (select count(*) from public.casino_sports_tickets where status = 'open'),
    'overdue', (select count(distinct s.ticket_id) from public.casino_sports_legs s join public.casino_sports_tickets t on t.id = s.ticket_id
                 where t.status = 'open' and s.result is null and s.kickoff + make_interval(hours => c.overdue_hours) <= p_now)
             -- decided ten minutes ago and still open: the payout itself is failing
             + (select count(*) from public.casino_sports_tickets t where t.status = 'open' and (
                  exists (select 1 from public.casino_sports_legs s where s.ticket_id = t.id and s.result = 'lose' and s.graded_at <= p_now - interval '10 minutes')
                  or not exists (select 1 from public.casino_sports_legs s where s.ticket_id = t.id and (s.result is null or s.graded_at > p_now - interval '10 minutes')))),
    'feed_ok_minutes', (select round(extract(epoch from p_now - max(f.ok_at)) / 60) from public.casino_sports_feed f),
    -- finals ESPN changed after we paid, that would have graded a bet differently
    'corrected', coalesce((select jsonb_agg(x) from (
        select g.id as game, g.away || ' at ' || g.home as name, g.away_score || '-' || g.home_score as paid_on, g.corrected,
               count(*) as bets, jsonb_agg(distinct s.ticket_id) as tickets
          from public.casino_sports_games g join public.casino_sports_legs s on s.game_id = g.id
         where g.corrected_at > p_now - interval '7 days' and s.result is not null
           and s.result is distinct from case when g.corrected->>'status' = 'off' then 'void' else
               public.casino_sports_grade(s.market, s.pick, s.line, (g.corrected->>'home')::int, (g.corrected->>'away')::int) end
         group by g.id) x), '[]'::jsonb))
    from public.casino_sports_cfg c where c.id;
$$;

-- ---------------------------------------------------------------- the rest of the casino counts open tickets

-- Money riding: seats, open hands, and open sports tickets. casino_total(), the VIP rules, the Lord, the reload and
-- the heist all read this one function.
create or replace function public.casino_riding(p_uid uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select sum(riding) from public.casino_seats where user_id = p_uid and left_at is null), 0)
       + coalesce((select sum(bet) from public.casino_rounds where user_id = p_uid and status = 'open'), 0)
       + coalesce((select sum(stake) from public.casino_sports_tickets where user_id = p_uid and status = 'open'), 0);
$$;

-- Picky's own card: chips on an open ticket aren't his yet.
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
         + coalesce((select sum(r.bet) from public.casino_rounds r where r.status = 'open'), 0)
         + coalesce((select sum(k.stake) from public.casino_sports_tickets k where k.status = 'open'), 0) as chips)
  select jsonb_build_object(
    'net', coalesce((select sum(net) from g), 0) - (select chips from out),
    'by_game', coalesce((select jsonb_object_agg(game, net - case when game = 'sportsbook' then
        coalesce((select sum(k.stake) from public.casino_sports_tickets k where k.status = 'open'), 0) else 0 end) from g), '{}'::jsonb));
$$;

-- The leaderboard ranks by wallet plus what's riding, like the Lord: a big open ticket doesn't drop anyone down the board.
create or replace function public.casino_leaderboard()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with lord as (select l.user_id from public.casino_lord l where l.active),
  boss as (select distinct t.user_id from public.teams t where t.commissioner is true and t.user_id is not null),
  wins as (
    select c.user_id, max(public.casino_feed_net(c)) as best
      from public.casino_ledger c
     where c.delta > 0 and c.game in ('slots', 'poker', 'blackjack', 'race')
       and not coalesce(c.note->>'refund' = 'true', false)
     group by c.user_id),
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
$$;

-- Picky's offers: someone who only bets sports is still playing, so no "come back" bonus for them.
create or replace function public.casino_promo_stats()
returns jsonb language sql stable security definer set search_path = public as $$
  with plays as (
    select l.user_id, l.game, l.created_at from public.casino_ledger l
     where l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race', 'sportsbook') and l.delta < 0
       and l.created_at > now() - interval '30 days')
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', w.user_id, 'team_id', t.team_id, 'team', t.team_name,
    'balance', w.balance, 'total', public.casino_total(w.user_id), 'broke_grants', w.broke_grants,
    'tier', public.casino_tier(w.user_id)->>'key',
    'vip', coalesce((select v.status from public.casino_vip v where v.user_id = w.user_id), 'none'),
    'vip_at', (public.casino_vip_cfg()->>'at')::bigint,
    'allowed', public.casino_allowed(public.casino_standing(w.user_id)) and not public.casino_arrested(w.user_id),
    'wallet_at', w.created_at,
    'last_play', (select max(l.created_at) from public.casino_ledger l where l.user_id = w.user_id
                    and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race', 'sportsbook')),
    'plays_30d', coalesce((select jsonb_object_agg(g, n) from (select p.game g, count(*) n from plays p
                             where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'plays_7d', (select count(*) from plays p where p.user_id = w.user_id and p.created_at > now() - interval '7 days'),
    'days_14', coalesce((select jsonb_agg(d order by d desc) from (select distinct (p.created_at at time zone 'America/Chicago')::date d
                          from plays p where p.user_id = w.user_id and p.created_at > now() - interval '14 days') x), '[]'::jsonb),
    'hours', coalesce((select jsonb_object_agg(h, n) from (select extract(hour from p.created_at at time zone 'America/Chicago')::int h, count(*) n
                         from plays p where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'optout', coalesce((select o.out from public.casino_promo_optout o where o.user_id = w.user_id), false),
    'promos_7d', (select count(*) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')
                    and o.sent_at > now() - interval '7 days'),
    'last_promo', (select max(o.sent_at) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')),
    'open_offer', exists (select 1 from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')
                    and ((o.status = 'offered' and o.expires_at > now() and o.sent_at is not null)
                         or (o.status = 'armed' and o.arm_until > now())))
  )), '[]'::jsonb)
  from public.casino_wallets w
  left join lateral (select t.team_id, t.team_name from public.teams t
                      where t.user_id = w.user_id and not coalesce(t.is_exhibition, false)
                      order by t.team_id limit 1) t on true
$$;

-- A lost ticket moves no money, so the wallet trigger never hears about it: VIP and the Lord look again here.
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_vip_ticket') then
    create constraint trigger casino_vip_ticket after insert or update of status on public.casino_sports_tickets
      deferrable initially deferred for each row execute function public.casino_vip_trg();
  end if;
end $$;

-- ---------------------------------------------------------------- who may call what
revoke execute on function public.casino_sports_payout(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_sports_grade(text, text, numeric, int, int) from public, anon, authenticated;
revoke execute on function public.casino_sports_num(text) from public, anon, authenticated;
revoke execute on function public.casino_sports_price(text, int) from public, anon, authenticated;
revoke execute on function public.casino_sports_chance(int) from public, anon, authenticated;
revoke execute on function public.casino_sports_apply(text, date, jsonb, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_due(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_feed_tick() from public, anon, authenticated;
revoke execute on function public.casino_sports_open(public.casino_sports_games, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_quote(public.casino_sports_games, text, text) from public, anon, authenticated;
revoke execute on function public.casino_sports_ticket_view(bigint) from public, anon, authenticated;
revoke execute on function public.casino_sports_place(uuid, jsonb, bigint, uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_settle(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_health(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_riding(uuid) from public, anon, authenticated;
revoke execute on function public.casino_house() from public, anon, authenticated;
grant execute on function public.casino_house() to service_role;
revoke execute on function public.casino_leaderboard() from public;
grant execute on function public.casino_leaderboard() to anon, authenticated;
revoke execute on function public.casino_promo_stats() from public, anon, authenticated;
grant execute on function public.casino_promo_stats() to service_role;
grant execute on function public.casino_sports_health(timestamptz) to service_role;
revoke execute on function public.casino_sports_state() from public, anon;
revoke execute on function public.casino_sports_bet(jsonb, bigint, uuid) from public, anon;
grant execute on function public.casino_sports_state() to authenticated;
grant execute on function public.casino_sports_bet(jsonb, bigint, uuid) to authenticated;

-- ---------------------------------------------------------------- the clock
-- Two more steps in the one-backend-a-minute tick (see 20261213140000 for why it's one job): settle with the other
-- database-only steps, the scoreboard reads last of all, so they can never hold up the pool's own scores.
create or replace procedure public.cron_minute_tick()
language plpgsql
-- No SET clause: a procedure with one can't COMMIT. Every name below is qualified.
as $$
declare
  live boolean;
  m int := extract(minute from now())::int;
  errs text[] := '{}';
  step text;
  cmd text;
begin
  begin
    live := cardinality(public.live_feed_dates()) > 0;
  exception when others then
    live := true;  -- can't tell: behave like before (run everything)
    errs := errs || ('live_feed_dates: ' || sqlerrm);
  end;

  -- DB-only steps first (fast), HTTP steps last.
  foreach step in array array['resolve-slot-picks', 'blackjack-open', 'blackjack-settle',
                              'bowlmania-finalize', 'casino-promo-wager-settle', 'casino-sports-settle',
                              'live-scores-edge', 'sync-live-lines',
                              'sync-espn-scores', 'casino-sports-feed'] loop
    continue when step = 'live-scores-edge' and not live;
    continue when step = 'sync-espn-scores' and not live and m % 10 <> 0;

    select j.command into cmd from cron.job j where j.jobname = step and not j.active;
    continue when cmd is null;  -- gone, or active on its own schedule

    begin
      execute cmd;
    exception when others then
      errs := errs || (step || ': ' || sqlerrm);
    end;
    commit;
  end loop;

  if cardinality(errs) > 0 then
    raise exception 'minute-tick: %', array_to_string(errs, ' | ');
  end if;
end;
$$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('casino-sports-settle', '* * * * *', 'select public.casino_sports_settle()');
    perform cron.schedule('casino-sports-feed', '* * * * *', 'select public.casino_sports_feed_tick()');
    perform cron.alter_job(j.jobid, active := false)
       from cron.job j where j.jobname in ('casino-sports-settle', 'casino-sports-feed');
  end if;
end $$;
