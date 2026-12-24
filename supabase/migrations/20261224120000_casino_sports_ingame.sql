-- In-game betting (Charlie, 2026-12-23: "pull in a poly market api or something ... live sports odds for free").
-- docs/casino.md "The Sportsbook" has it in words.
--   * A small program on the Mac (tools/casino/sportslive, LaunchAgent com.pickem.sports-live) reads ESPN's live scores
--     and Polymarket's public order books every few seconds and hands them to casino_sports_live_push(). Reads only: no
--     account, no key, no trading. No model.
--   * Our price: what it costs to buy that side on the market, plus live_margin, rounded against the player.
--   * A bet waits live_delay seconds. Nothing is taken until then. It goes in only if a read made AFTER the wait shows
--     the same score, the same line, no pause, and a price within live_slack of the one the player saw. The server
--     decides, on the next push; the player can't choose the moment. live_slack is smaller than live_margin, so knowing
--     about a play first is worth nothing: the price has moved, or it didn't matter.
--   * Quotes older than live_fresh seconds don't exist. If the program or the market stops, in-game betting is simply
--     off, and pregame betting, scores and paying go on without it.
--   * Settled on ESPN's final score like every other bet, never on the market.
--   * Switches: casino_sports_cfg.live_enabled, casino_sports_leagues.live, casino_sports_games.live_off.
-- Additive: new columns and tables, two functions replaced (ticket_view, state). Nothing is dropped or deleted.

alter table public.casino_sports_cfg add column if not exists live_enabled boolean not null default false;
alter table public.casino_sports_cfg add column if not exists live_delay  int not null default 8;         -- seconds a bet waits
alter table public.casino_sports_cfg add column if not exists live_fresh  int not null default 15;        -- seconds a quote lives
alter table public.casino_sports_cfg add column if not exists live_margin numeric not null default 0.02;  -- added to the chance we charge for
alter table public.casino_sports_cfg add column if not exists live_slack  numeric not null default 0.015; -- how far a price may move during the wait
alter table public.casino_sports_leagues add column if not exists live     boolean not null default true;
alter table public.casino_sports_games   add column if not exists live_off boolean not null default false;
alter table public.casino_sports_tickets add column if not exists live jsonb;    -- a bet made during the game: the score it was made at

-- The market right now, one row per game being played. Chances are the home side's, or the over's.
create unlogged table if not exists public.casino_sports_live (
  game_id    bigint primary key,
  at         timestamptz not null,       -- when it was read
  home_score int not null, away_score int not null,
  paused     text,                       -- why there's no betting at this moment
  ml_bid     numeric, ml_ask numeric,
  spread     numeric, spread_bid numeric, spread_ask numeric,
  total      numeric, total_bid  numeric, total_ask  numeric
);
-- Bets waiting out the delay, and what became of them. No money has moved until outcome = 'placed'.
create table if not exists public.casino_sports_asks (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        uuid not null,
  game_id    bigint not null references public.casino_sports_games(id),
  market     text not null check (market in ('spread', 'ml', 'total')),
  pick       text not null check (pick in ('home', 'away', 'over', 'under')),
  line       numeric,
  price      int not null check (abs(price) >= 100),
  stake      bigint not null check (stake > 0),
  home_score int not null, away_score int not null,
  asked_at   timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  outcome    text check (outcome in ('placed', 'moved', 'closed', 'late', 'refused')),
  why        text,
  ticket_id  bigint references public.casino_sports_tickets(id),
  unique (user_id, key)
);
create unique index if not exists casino_sports_asks_one on public.casino_sports_asks (user_id) where decided_at is null;

do $$ declare t text; begin
  foreach t in array array['casino_sports_live', 'casino_sports_asks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to service_role', t);
  end loop;
end $$;
revoke all on sequence public.casino_sports_asks_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------- prices

-- A chance -> the American price for it, rounded against the player. 0.55 -> -123, 0.4 -> +150.
create or replace function public.casino_sports_american(p numeric)
returns int language sql immutable set search_path = public as $$
  select case when p <= 0 or p >= 1 then null when p >= 0.5 then -greatest(100, ceil(100 * p / (1 - p)))::int
              else greatest(100, floor(100 * (1 - p) / p))::int end;
$$;

-- Why this game can't be bet right now, or null when it can. The one test the page, the asking and the deciding share.
create or replace function public.casino_sports_live_shut(g public.casino_sports_games, v public.casino_sports_live, p_now timestamptz)
returns text language sql stable security definer set search_path = public as $$
  select case
    when not c.enabled or not c.live_enabled or g.live_off or g.status is distinct from 'in'
      or not exists (select 1 from public.casino_sports_leagues l where l.key = g.league and l.active and l.live) then 'off'
    when v.game_id is null or v.at < p_now - make_interval(secs => c.live_fresh) then 'no fresh price'
    when (v.home_score, v.away_score) is distinct from (g.home_score, g.away_score) then 'just scored'
    else v.paused end
    from public.casino_sports_cfg c where c.id;
$$;

-- One side's line, price and chance. No row: not offered (no market, too wide, or as good as decided).
create or replace function public.casino_sports_live_quote(v public.casino_sports_live, p_market text, p_pick text)
returns table (line numeric, price int, chance numeric) language sql stable security definer set search_path = public as $$
  select q.line, public.casino_sports_american(q.cost + c.live_margin), q.cost + c.live_margin
    from (values
      ('ml',     'home',  null::numeric, v.ml_ask,         v.ml_bid,     v.ml_ask),
      ('ml',     'away',  null::numeric, 1 - v.ml_bid,     v.ml_bid,     v.ml_ask),
      ('spread', 'home',  v.spread,      v.spread_ask,     v.spread_bid, v.spread_ask),
      ('spread', 'away',  -v.spread,     1 - v.spread_bid, v.spread_bid, v.spread_ask),
      ('total',  'over',  v.total,       v.total_ask,      v.total_bid,  v.total_ask),
      ('total',  'under', v.total,       1 - v.total_bid,  v.total_bid,  v.total_ask)
    ) q(market, pick, line, cost, bid, ask), public.casino_sports_cfg c
   where c.id and q.market = p_market and q.pick = p_pick and q.ask > q.bid and q.ask - q.bid <= 0.04
     and (q.market = 'ml' or q.line is not null) and q.cost between 0.04 and 0.95;
$$;

-- Games being played with their live prices, and games over within the last three hours.
create or replace function public.casino_sports_live_games(t timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'league', g.league, 'start_at', g.start_at,
      'title', g.title, 'home', g.home, 'away', g.away, 'home_abbr', g.home_abbr, 'away_abbr', g.away_abbr, 'status', g.status,
      'home_score', g.home_score, 'away_score', g.away_score, 'detail', g.detail, 'seen', greatest(g.read_at, g.live_at),
      'shut', case when g.status = 'in' then s.shut end)
      || case when g.status = 'in' and s.shut is null then jsonb_build_object(
        'ml', case when mh.price is not null or ma.price is not null then jsonb_build_object('home', mh.price, 'away', ma.price) end,
        'spread', case when sh.price is not null or sa.price is not null then jsonb_build_object('line', v.spread, 'home', sh.price, 'away', sa.price) end,
        'total', case when tv.price is not null or tu.price is not null then jsonb_build_object('line', v.total, 'over', tv.price, 'under', tu.price) end)
        else '{}' end
      order by (g.status = 'final'), g.start_at, g.id), '[]'::jsonb)
    from public.casino_sports_games g join public.casino_sports_leagues l on l.key = g.league and l.active
    left join public.casino_sports_live v on v.game_id = g.id
    cross join lateral (select public.casino_sports_live_shut(g, v, t) as shut) s
    left join lateral public.casino_sports_live_quote(v, 'ml', 'home') mh on true
    left join lateral public.casino_sports_live_quote(v, 'ml', 'away') ma on true
    left join lateral public.casino_sports_live_quote(v, 'spread', 'home') sh on true
    left join lateral public.casino_sports_live_quote(v, 'spread', 'away') sa on true
    left join lateral public.casino_sports_live_quote(v, 'total', 'over') tv on true
    left join lateral public.casino_sports_live_quote(v, 'total', 'under') tu on true
   where g.home_score is not null and (g.status = 'in' and g.start_at > t - interval '8 hours'
      or g.status = 'final' and g.result_since > t - interval '3 hours');
$$;

-- ---------------------------------------------------------------- betting

-- What the page hears about a waiting bet.
create or replace function public.casino_sports_ask_view(a public.casino_sports_asks)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when a.id is null then null else jsonb_build_object('key', a.key, 'game', a.game_id, 'market', a.market, 'pick', a.pick,
    'line', a.line, 'price', a.price, 'stake', a.stake, 'outcome', a.outcome, 'why', a.why,
    'wait', greatest(0, ceil(extract(epoch from a.asked_at - clock_timestamp())) + (select live_delay from public.casino_sports_cfg where id)),
    'ticket', case when a.ticket_id is not null then public.casino_sports_ticket_view(a.ticket_id) end) end;
$$;

-- Ask for an in-game bet: one game, one pick, the line and price on the page. Takes nothing.
--   {ok: true, ask}                                 waiting (or, for a key already used, what became of it)
--   {ok: false, reason: 'changed', open, line, price}   not at that price any more
create or replace function public.casino_sports_live_bet(p_game bigint, p_market text, p_pick text, p_line numeric, p_price int, p_stake bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u uuid := public.casino_require_loser(); c public.casino_sports_cfg; t timestamptz; bal bigint; q record; shut text;
  g public.casino_sports_games; v public.casino_sports_live; a public.casino_sports_asks; pays_ bigint;
begin
  if p_key is null or p_game is null or p_market is null or p_pick is null or p_price is null or p_stake is null or p_stake < 1 or abs(p_price) < 100 then
    raise exception 'casino: that bet is missing something' using errcode = 'P0001';
  end if;
  select balance into bal from public.casino_wallets where user_id = u for update;   -- one at a time per player
  t := clock_timestamp();
  select * into a from public.casino_sports_asks where user_id = u and key = p_key;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_sports_ask_view(a)); end if;
  update public.casino_sports_asks set decided_at = t, outcome = 'late' where user_id = u and decided_at is null and asked_at < t - interval '45 seconds';
  if exists (select 1 from public.casino_sports_asks where user_id = u and decided_at is null) then
    raise exception 'casino: One live bet at a time. The last one is still going in.' using errcode = 'P0001';
  end if;
  select * into c from public.casino_sports_cfg where id;
  if (select count(*) from public.casino_sports_tickets where user_id = u and status = 'open') >= c.max_open then
    raise exception 'casino: % open bets is the most you can have. Let one finish first.', c.max_open using errcode = 'P0001';
  end if;
  select * into g from public.casino_sports_games where id = p_game;
  select * into v from public.casino_sports_live where game_id = p_game;
  shut := public.casino_sports_live_shut(g, v, t);
  select * into q from public.casino_sports_live_quote(v, p_market, p_pick);
  if shut is not null or q.price is null then return jsonb_build_object('ok', false, 'reason', 'changed', 'open', false, 'why', shut); end if;
  if q.line is distinct from p_line or abs(public.casino_sports_chance(p_price) - q.chance) > c.live_slack then
    return jsonb_build_object('ok', false, 'reason', 'changed', 'open', true, 'line', q.line, 'price', q.price);
  end if;
  pays_ := public.casino_sports_payout(p_stake, array[p_price]);
  if pays_ > c.max_payout then
    raise exception 'casino: one ticket pays % at most. Lower the bet.', to_char(c.max_payout, 'FM999,999,999,999') using errcode = 'P0001';
  end if;
  if coalesce(bal, 0) < p_stake then raise exception 'casino: You don''t have that many Picky Bucks.' using errcode = 'P0001'; end if;
  insert into public.casino_sports_asks (user_id, key, game_id, market, pick, line, price, stake, home_score, away_score, asked_at)
  values (u, p_key, p_game, p_market, p_pick, p_line, p_price, p_stake, v.home_score, v.away_score, t) returning * into a;
  return jsonb_build_object('ok', true, 'ask', public.casino_sports_ask_view(a));
end $$;

-- Decide the bets whose wait is over, on a read made after it. Runs with every push.
create or replace function public.casino_sports_live_decide()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record; c public.casino_sports_cfg; a public.casino_sports_asks; g public.casino_sports_games; v public.casino_sports_live; q record;
  t timestamptz; res text; msg text; tid bigint; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_sports_live')) then return 0; end if;
  select * into c from public.casino_sports_cfg where id;
  for r in select id, user_id from public.casino_sports_asks where decided_at is null and asked_at <= clock_timestamp() - make_interval(secs => c.live_delay) order by id loop
    res := null; msg := null; tid := null;
    begin
      perform 1 from public.casino_wallets where user_id = r.user_id for update;
      select * into a from public.casino_sports_asks where id = r.id and decided_at is null for update;
      continue when a.id is null;
      t := clock_timestamp();
      select * into g from public.casino_sports_games where id = a.game_id;
      select * into v from public.casino_sports_live where game_id = a.game_id;
      if a.asked_at < t - interval '45 seconds' then res := 'late';
      elsif v.at is null or v.at < a.asked_at + make_interval(secs => c.live_delay) then continue;   -- the next read decides
      else
        msg := public.casino_sports_live_shut(g, v, t);
        select * into q from public.casino_sports_live_quote(v, a.market, a.pick);
        if (v.home_score, v.away_score) is distinct from (a.home_score, a.away_score) then res := 'moved'; msg := 'just scored';
        elsif msg is not null or q.price is null then res := 'closed';
        elsif q.line is distinct from a.line or abs(public.casino_sports_chance(a.price) - q.chance) > c.live_slack then res := 'moved';
        else
          -- the ordinary bet rules: whole chips, the room's minimum and maximum, covered by the balance
          tid := nextval('public.casino_sports_tickets_id_seq');
          perform public.casino_take_bet(a.user_id, 'sportsbook', a.stake, jsonb_build_object('ticket', tid, 'legs', 1, 'live', true));
          insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at, live)
          values (tid, a.user_id, a.key, a.stake, public.casino_sports_payout(a.stake, array[a.price]), t,
                  jsonb_build_object('home', a.home_score, 'away', a.away_score, 'detail', g.detail));
          insert into public.casino_sports_legs (ticket_id, game_id, market, pick, line, price, kickoff, home_id, away_id)
          values (tid, a.game_id, a.market, a.pick, a.line, a.price, g.start_at, g.home_id, g.away_id);
          res := 'placed';
        end if;
      end if;
    exception when others then
      res := 'refused'; tid := null; msg := left(regexp_replace(sqlerrm, '^casino: ', ''), 200);   -- its own work rolled back: no chips moved
    end;
    update public.casino_sports_asks set decided_at = clock_timestamp(), outcome = res, why = msg, ticket_id = tid where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- What a page with a live game open asks every few seconds. Small on purpose.
create or replace function public.casino_sports_live_state()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); t timestamptz := clock_timestamp(); a public.casino_sports_asks;
begin
  select * into a from public.casino_sports_asks where user_id = u and asked_at > t - interval '3 minutes' order by id desc limit 1;
  if a.decided_at is null and a.asked_at < t - interval '45 seconds' then a.outcome := 'late'; end if;   -- never placed after that
  return jsonb_build_object('now', t, 'live_on', (select live_enabled from public.casino_sports_cfg where id),
    'live', case when (select enabled from public.casino_sports_cfg where id) then public.casino_sports_live_games(t) else '[]'::jsonb end,
    'ask', public.casino_sports_ask_view(a), 'balance', (select w.balance from public.casino_wallets w where w.user_id = u));
end $$;

-- ---------------------------------------------------------------- the feed

-- The Mac's reads. p: {note, games: [{id, age (ms since it was read), home_id, away_id, home, away, detail, paused, ml: [bid, ask], spread: [line, bid, ask], total: [line, bid, ask]}]}
-- Scores only for a game being played; a final is always the minute tick's, read twice. Answers which games may be bet at all.
create or replace function public.casino_sports_live_push(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e jsonb; g public.casino_sports_games; swap boolean; t timestamptz; h int; a int; n int := 0; m jsonb; s jsonb; o jsonb; q text;
  now_ timestamptz := clock_timestamp(); err text;
begin
  insert into public.casino_sports_beat as b (part, at, note) values ('live', now_, left(p->>'note', 200))
    on conflict (part) do update set at = excluded.at, note = excluded.note;
  for e in select * from jsonb_array_elements(coalesce(p->'games', '[]')) loop
    begin
      t := now_ - make_interval(secs => greatest(0, (e->>'age')::numeric) / 1000.0);
      select * into g from public.casino_sports_games where id = (e->>'id')::bigint for no key update;
      -- not ours, over, or a "live" game that isn't due yet
      continue when g.id is null or g.status not in ('pre', 'in') or g.start_at > now_ + interval '15 minutes';
      swap := g.home_id = e->>'away_id' and g.away_id = e->>'home_id';      -- ESPN swapped the sides at a neutral site
      continue when not swap and (g.home_id is distinct from e->>'home_id' or g.away_id is distinct from e->>'away_id');
      h := (e->>'home')::int; a := (e->>'away')::int; m := e->'ml'; s := e->'spread'; o := e->'total';
      if swap then
        h := (e->>'away')::int; a := (e->>'home')::int;
        if jsonb_typeof(m) = 'array' then m := jsonb_build_array(1 - (m->>1)::numeric, 1 - (m->>0)::numeric); end if;
        if jsonb_typeof(s) = 'array' then s := jsonb_build_array(-(s->>0)::numeric, 1 - (s->>2)::numeric, 1 - (s->>1)::numeric); end if;
      end if;
      if h is null or a is null or g.live_at > t then continue; end if;
      if g.status = 'pre' or (g.home_score, g.away_score) is distinct from (h, a) or g.detail is distinct from left(e->>'detail', 60)
         or g.live_at is null or g.live_at < t - interval '20 seconds' then
        update public.casino_sports_games set status = 'in', home_score = h, away_score = a, detail = left(e->>'detail', 60), live_at = t,
          score_at = case when (home_score, away_score) is distinct from (h, a) then t else score_at end where id = g.id;
      end if;
      -- half points only: a tie with a live line can't happen
      if coalesce(abs((s->>0)::numeric * 2) % 2, 0) <> 1 then s := null; end if;
      if coalesce(abs((o->>0)::numeric * 2) % 2, 0) <> 1 then o := null; end if;
      insert into public.casino_sports_live as l (game_id, at, home_score, away_score, paused, ml_bid, ml_ask, spread, spread_bid, spread_ask, total, total_bid, total_ask)
      values (g.id, t, h, a, left(e->>'paused', 60), (m->>0)::numeric, (m->>1)::numeric,
              (s->>0)::numeric, (s->>1)::numeric, (s->>2)::numeric, (o->>0)::numeric, (o->>1)::numeric, (o->>2)::numeric)
      on conflict (game_id) do update set at = excluded.at, home_score = excluded.home_score, away_score = excluded.away_score, paused = excluded.paused,
        ml_bid = excluded.ml_bid, ml_ask = excluded.ml_ask, spread = excluded.spread, spread_bid = excluded.spread_bid, spread_ask = excluded.spread_ask,
        total = excluded.total, total_bid = excluded.total_bid, total_ask = excluded.total_ask;
      n := n + 1;
    exception when others then err := left(e->>'id' || ': ' || sqlerrm, 200);   -- one bad game never stops the rest
    end;
  end loop;
  perform public.casino_sports_live_decide();
  return jsonb_build_object('n', n, 'error', err, 'on', (select enabled and live_enabled from public.casino_sports_cfg where id),
    'leagues', (select jsonb_agg(key) from public.casino_sports_leagues where active and live));
end $$;

-- For the Mac's watchdog (service role): is the program alive, and do games being played have a price?
create or replace function public.casino_sports_live_health(p_now timestamptz default clock_timestamp())
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', c.enabled and c.live_enabled,
      'beat_minutes', (select round(extract(epoch from p_now - b.at) / 60, 1) from public.casino_sports_beat b where b.part = 'live'),
      'note', (select b.note from public.casino_sports_beat b where b.part = 'live'),
      'playing', count(g.id), 'priced', count(g.id) filter (where public.casino_sports_live_shut(g, v, p_now) is null),
      'fresh', count(g.id) filter (where v.at > p_now - make_interval(secs => c.live_fresh)),
      'waiting', (select count(*) from public.casino_sports_asks a where a.decided_at is null and a.asked_at < p_now - interval '45 seconds'))
    from public.casino_sports_cfg c
    left join (public.casino_sports_games g join public.casino_sports_leagues l on l.key = g.league and l.active and l.live)
      on g.status = 'in' and not g.live_off and g.start_at between p_now - interval '5 hours' and p_now
    left join public.casino_sports_live v on v.game_id = g.id
   where c.id group by c.enabled, c.live_enabled;
$$;

-- ---------------------------------------------------------------- the two older functions that show it

create or replace function public.casino_sports_ticket_view(p_id bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'stake', t.stake, 'pays', t.pays, 'status', t.status, 'payout', t.payout,
    'placed_at', t.placed_at, 'live', t.live, 'settled_at', t.settled_at,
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
    'live_on', c.live_enabled, 'live', case when c.enabled then public.casino_sports_live_games(t) else '[]'::jsonb end,
    'open', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.id desc)
      from public.casino_sports_tickets k where k.user_id = u and k.status = 'open'), '[]'::jsonb),
    'settled', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.settled_at desc, k.id desc)
      from (select x.id, x.settled_at from public.casino_sports_tickets x where x.user_id = u and x.status <> 'open'
             order by x.settled_at desc, x.id desc limit 20) k), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- who may call what
revoke execute on function public.casino_sports_american(numeric) from public, anon, authenticated;
revoke execute on function public.casino_sports_live_shut(public.casino_sports_games, public.casino_sports_live, timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_live_quote(public.casino_sports_live, text, text) from public, anon, authenticated;
revoke execute on function public.casino_sports_live_games(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_ask_view(public.casino_sports_asks) from public, anon, authenticated;
revoke execute on function public.casino_sports_live_decide() from public, anon, authenticated;
revoke execute on function public.casino_sports_live_push(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_sports_ticket_view(bigint) from public, anon, authenticated;
revoke execute on function public.casino_sports_state() from public, anon;
revoke execute on function public.casino_sports_live_state() from public, anon;
revoke execute on function public.casino_sports_live_bet(bigint, text, text, numeric, int, bigint, uuid) from public, anon;
revoke execute on function public.casino_sports_live_health(timestamptz) from public, anon, authenticated;
grant execute on function public.casino_sports_live_push(jsonb) to service_role;
grant execute on function public.casino_sports_live_health(timestamptz) to service_role;
grant execute on function public.casino_sports_state() to authenticated;
grant execute on function public.casino_sports_live_state() to authenticated;
grant execute on function public.casino_sports_live_bet(bigint, text, text, numeric, int, bigint, uuid) to authenticated;
