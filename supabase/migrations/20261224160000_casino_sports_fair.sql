-- The Sportsbook can't be gamed (Charlie, 2026-12-23: "make sure all the odds are working perfectly so that no one
-- arbitrages it"). docs/casino.md "The Sportsbook", "Fair prices", has it in words.
--   1. Pregame prices are checked against the betting market all the time (casino_sports_refs, filled by the Mac's
--      sports-live program). A price better than the market's own by more than price_tol, or one nobody checked in the
--      last minutes, isn't offered. It comes back by itself. Switch: casino_sports_cfg.price_check.
--   2. An in-game bet takes its stake when it is ASKED and gives it back if it isn't placed. Before this a player could
--      spend the wallet elsewhere during the wait, and the bet fell through: a free look at the next 8 seconds.
--   3. In-game bets are refused while a bonus's betting clock runs, like pregame ones.
--   4. No sure wins: a bet that, with the player's other open bets on that game, pays back at least everything staked
--      whatever the score, is refused. A smaller bet on the other side is fine.
--   5. The same game listed twice can't be two legs of a parlay.
-- Additive. Nothing is dropped or deleted.

alter table public.casino_sports_cfg add column if not exists price_check boolean not null default false;
alter table public.casino_sports_cfg add column if not exists price_tol numeric not null default 0.005;   -- how far under the market's middle our price may be
alter table public.casino_sports_asks add column if not exists hold bigint;   -- the ticket number its stake was taken under; null: nothing taken (older asks)

-- The market's own chance for exactly our line, the home side's or the over's. One row per game before it starts.
create unlogged table if not exists public.casino_sports_refs (
  game_id bigint primary key,
  at      timestamptz not null,
  ml      numeric,
  spread  numeric, spread_p numeric,
  total   numeric, total_p  numeric
);
alter table public.casino_sports_refs enable row level security;
revoke all on public.casino_sports_refs from public, anon, authenticated;
grant select on public.casino_sports_refs to service_role;

-- ---------------------------------------------------------------- 1. pregame prices against the market

-- The game with every market it may not offer right now blanked out. The page, the slip and the bet all read this.
create or replace function public.casino_sports_priced(g public.casino_sports_games)
returns public.casino_sports_games language plpgsql stable security definer set search_path = public as $$
declare c public.casino_sports_cfg; r public.casino_sports_refs; t timestamptz := clock_timestamp();
begin
  select * into c from public.casino_sports_cfg where id;
  if not c.price_check then return g; end if;
  select * into r from public.casino_sports_refs where game_id = g.id
     and at > t - case when g.start_at < t + interval '3 hours' then interval '75 seconds' else interval '3 minutes' end;
  if not coalesce(public.casino_sports_chance(g.ml_home) >= r.ml - c.price_tol
              and public.casino_sports_chance(g.ml_away) >= 1 - r.ml - c.price_tol, false) then
    g.ml_home := null; g.ml_away := null;
  end if;
  if not coalesce(g.spread_home = r.spread and public.casino_sports_chance(g.spread_home_px) >= r.spread_p - c.price_tol
              and public.casino_sports_chance(g.spread_away_px) >= 1 - r.spread_p - c.price_tol, false) then
    g.spread_home := null; g.spread_home_px := null; g.spread_away_px := null;
  end if;
  if not coalesce(g.total = r.total and public.casino_sports_chance(g.over_px) >= r.total_p - c.price_tol
              and public.casino_sports_chance(g.under_px) >= 1 - r.total_p - c.price_tol, false) then
    g.total := null; g.over_px := null; g.under_px := null;
  end if;
  return g;
end $$;

-- The current line and price of one side, from that side's point of view. No row: not offered.
create or replace function public.casino_sports_quote(g public.casino_sports_games, p_market text, p_pick text)
returns table (line numeric, price int) language sql stable security definer set search_path = public as $$
  select q.line, q.price from public.casino_sports_priced(g) p cross join lateral (values
      ('spread', 'home',  p.spread_home,  p.spread_home_px, p.spread_home is not null),
      ('spread', 'away', -p.spread_home,  p.spread_away_px, p.spread_home is not null),
      ('total',  'over',  p.total,        p.over_px,        p.total is not null),
      ('total',  'under', p.total,        p.under_px,       p.total is not null),
      ('ml',     'home',  null::numeric,  p.ml_home,        p.ml_home is not null),
      ('ml',     'away',  null::numeric,  p.ml_away,        p.ml_away is not null)
    ) q(market, pick, line, price, offered)
   where q.market = p_market and q.pick = p_pick and q.offered and q.price is not null;
$$;

-- The Mac's reads. p: {games: [{id, home_id, age (ms), ml, spread: [line, chance], total: [line, chance]}]}, seen from home_id's side.
-- Answers with the games and lines that want checking, so the next round asks the market about exactly those.
create or replace function public.casino_sports_refs_push(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e jsonb; g public.casino_sports_games; q public.casino_sports_games; swap boolean; t timestamptz := clock_timestamp(); n int := 0; bad int := 0; off_ text[] := '{}';
begin
  for e in select * from jsonb_array_elements(coalesce(p->'games', '[]')) loop
    begin
      select * into g from public.casino_sports_games where id = (e->>'id')::bigint;
      continue when g.id is null or e->>'home_id' not in (g.home_id, g.away_id);
      swap := g.home_id <> e->>'home_id';
      insert into public.casino_sports_refs as r (game_id, at, ml, spread, spread_p, total, total_p)
      values (g.id, t - make_interval(secs => greatest(0, (e->>'age')::numeric) / 1000.0),
        case when swap then 1 - (e->>'ml')::numeric else (e->>'ml')::numeric end,
        case when swap then -(e #>> '{spread,0}')::numeric else (e #>> '{spread,0}')::numeric end,
        case when swap then 1 - (e #>> '{spread,1}')::numeric else (e #>> '{spread,1}')::numeric end,
        (e #>> '{total,0}')::numeric, (e #>> '{total,1}')::numeric)
      on conflict (game_id) do update set at = excluded.at, ml = excluded.ml, spread = excluded.spread, spread_p = excluded.spread_p,
        total = excluded.total, total_p = excluded.total_p;
      n := n + 1;
      -- the market has left our price behind: ask ESPN again on the next minute instead of waiting its turn
      q := public.casino_sports_priced(g);
      if g.status = 'pre' and (g.ml_home is not null and q.ml_home is null and e->>'ml' is not null
           or g.spread_home is not null and q.spread_home is null and jsonb_typeof(e->'spread') = 'array' and abs((e #>> '{spread,0}')::numeric) = abs(g.spread_home)
           or g.total is not null and q.total is null and jsonb_typeof(e->'total') = 'array' and (e #>> '{total,0}')::numeric = g.total) then
        off_ := off_ || g.id::text;
        update public.casino_sports_feed f set fetched_at = f.fetched_at - interval '1 hour'
         where f.league = g.league and f.day = g.day and f.fails = 0 and f.fetched_at between t - interval '1 hour' and t - interval '50 seconds';
      end if;
    exception when others then bad := bad + 1;
    end;
  end loop;
  insert into public.casino_sports_beat as b (part, at, note)
  values ('refs', t, n || ' checked' || case when cardinality(off_) > 0 then ', held back: ' || array_to_string(off_, ' ') else '' end)
    on conflict (part) do update set at = excluded.at, note = excluded.note;
  return jsonb_build_object('n', n, 'bad', bad, 'on', (select enabled from public.casino_sports_cfg where id),
    'want', coalesce((select jsonb_agg(jsonb_build_object('id', x.id::text, 'league', x.league, 'day', x.day, 'home_id', x.home_id,
        'start', x.start_at, 'spread', x.spread_home, 'total', x.total) order by x.start_at)
      from public.casino_sports_games x join public.casino_sports_leagues l on l.key = x.league and l.active
     where x.status = 'pre' and x.start_ok and x.start_at > t and (x.spread_home is not null or x.total is not null or x.ml_home is not null)), '[]'));
end $$;

-- For the Mac's watchdog (service role): is the check running, and how much of the board does it hold back?
create or replace function public.casino_sports_price_health(p_now timestamptz default clock_timestamp())
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (select g, public.casino_sports_priced(g) as p from public.casino_sports_games g where g.start_at > p_now and public.casino_sports_open(g, p_now)),
  m as (select count(*) filter (where x.had) as lines, count(*) filter (where x.had and x.ok) as offered,
           count(*) filter (where x.ok and x.sum < 1) as sure from b cross join lateral (values
      ((b.g).ml_home is not null, (b.p).ml_home is not null, public.casino_sports_chance((b.p).ml_home) + public.casino_sports_chance((b.p).ml_away)),
      ((b.g).spread_home is not null, (b.p).spread_home is not null, public.casino_sports_chance((b.p).spread_home_px) + public.casino_sports_chance((b.p).spread_away_px)),
      ((b.g).total is not null, (b.p).total is not null, public.casino_sports_chance((b.p).over_px) + public.casino_sports_chance((b.p).under_px))) x(had, ok, sum))
  select jsonb_build_object('on', c.enabled and c.price_check, 'lines', m.lines, 'offered', m.offered, 'sure', m.sure,
      'beat_minutes', (select round(extract(epoch from p_now - a.at) / 60, 1) from public.casino_sports_beat a where a.part = 'refs'),
      'note', (select a.note from public.casino_sports_beat a where a.part = 'refs'))
    from public.casino_sports_cfg c, m where c.id;
$$;

-- ---------------------------------------------------------------- 4. no sure wins

-- Would this player's open bets on this game, this one included, pay back everything staked whatever happens?
-- p_add: a bet not written yet, {market, pick, line, stake, pays}. A parlay counts as if its other legs win, so it errs
-- on the side of refusing. Bets that all lean one way can always all lose, so they are never a sure win.
create or replace function public.casino_sports_sure_win(p_uid uuid, p_game bigint, p_add jsonb default null)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare g public.casino_sports_games; b jsonb; worst numeric; staked numeric;
begin
  select coalesce(jsonb_agg(x), '[]') into b from (
    select s.market, s.pick, s.line, t.stake, t.pays, (select count(*) from public.casino_sports_legs o where o.ticket_id = t.id) = 1 as single
      from public.casino_sports_tickets t join public.casino_sports_legs s on s.ticket_id = t.id
     where t.user_id = p_uid and t.status = 'open' and s.game_id = p_game and s.result is null) x;
  if p_add is not null then b := b || (p_add || '{"single": true}'); end if;
  if not exists (select 1 from jsonb_array_elements(b) x where x->>'pick' in ('home', 'over'))
     or not exists (select 1 from jsonb_array_elements(b) x where x->>'pick' in ('away', 'under')) then return false; end if;
  select * into g from public.casino_sports_games where id = p_game;
  select sum((x->>'stake')::numeric) into staked from jsonb_array_elements(b) x;
  -- every score that can matter: either side of every line, a tie, and blowouts; nothing below the score on the board
  with l as (select x->>'market' as market, x->>'pick' as pick, (x->>'line')::numeric as line, (x->>'stake')::numeric as stake, (x->>'pays')::numeric as pays, (x->>'single')::boolean as single
               from jsonb_array_elements(b) x),
  m as (select distinct v from (select -120 v union all select 120 union all select generate_series(-3, 3)
          union all select (case when pick = 'home' then -1 else 1 end * trunc(line))::int + d from l, generate_series(-3, 3) d where market = 'spread') a),
  s as (select distinct v from (select 0 v union all select 1 union all select generate_series(120, 125) union all select generate_series(400, 401)
          union all select trunc(line)::int + d from l, generate_series(-3, 3) d where market = 'total'
          union all select abs(m.v) + d from m, generate_series(0, 1) d) a where v >= 0),
  r as (select (s.v + m.v) / 2 as h, (s.v - m.v) / 2 as a from m, s
         where s.v >= abs(m.v) and (s.v + m.v) % 2 = 0 and (m.v <> 0 or g.league = 'nfl')),
  o as (select r.h, r.a, sum(case x.res when 'win' then l.pays when 'push' then case when l.single then l.stake else l.pays end else 0 end) as back
          from r, l, lateral (select public.casino_sports_grade(l.market, l.pick, l.line, r.h, r.a) as res) x
         where g.status <> 'in' or r.h >= coalesce(g.home_score, 0) and r.a >= coalesce(g.away_score, 0)
         group by r.h, r.a)
  select min(back) into worst from o;
  return coalesce(worst >= staked, false);
end $$;

create or replace function public.casino_sports_legs_trg()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select distinct n.ticket_id, n.game_id, t.user_id from new_legs n join public.casino_sports_tickets t on t.id = n.ticket_id where t.status = 'open' loop
    if public.casino_sports_sure_win(r.user_id, r.game_id) then
      raise exception 'casino: with your other bet on this game you''d win no matter what. The house passes. A smaller bet is fine.' using errcode = 'P0001';
    end if;
  end loop;
  if exists (select 1 from new_legs a join new_legs b on a.ticket_id = b.ticket_id and a.game_id < b.game_id
               and (a.home_id in (b.home_id, b.away_id) or a.away_id in (b.home_id, b.away_id))
               and abs(extract(epoch from a.kickoff - b.kickoff)) < 43200
               and (select g.league from public.casino_sports_games g where g.id = a.game_id) = (select g.league from public.casino_sports_games g where g.id = b.game_id)) then
    raise exception 'casino: those two picks are the same game. One pick per game on a ticket.' using errcode = 'P0001';
  end if;
  return null;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_sports_legs_fair') then
    create trigger casino_sports_legs_fair after insert on public.casino_sports_legs
      referencing new table as new_legs for each statement execute function public.casino_sports_legs_trg();
  end if;
end $$;

-- ---------------------------------------------------------------- 2 and 3. an in-game bet's stake is taken when it's asked

-- Money riding: seats, open hands, open sports tickets, and in-game bets waiting to go in.
create or replace function public.casino_riding(p_uid uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select sum(riding) from public.casino_seats where user_id = p_uid and left_at is null), 0)
       + coalesce((select sum(bet) from public.casino_rounds where user_id = p_uid and status = 'open'), 0)
       + coalesce((select sum(stake) from public.casino_sports_tickets where user_id = p_uid and status = 'open'), 0)
       + coalesce((select sum(stake) from public.casino_sports_asks where user_id = p_uid and decided_at is null and hold is not null), 0);
$$;

-- Picky's own card: chips on an open ticket, or waiting to go on one, aren't his yet.
create or replace function public.casino_house()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with g as (
    select c.game, -sum(c.delta) as net
      from public.casino_ledger c
     where c.game not in ('welcome', 'broke', 'test')
     group by c.game),
  sports as (
    select coalesce((select sum(k.stake) from public.casino_sports_tickets k where k.status = 'open'), 0)
         + coalesce((select sum(q.stake) from public.casino_sports_asks q where q.decided_at is null and q.hold is not null), 0) as chips),
  out as (
    select coalesce((select sum(s.riding) from public.casino_seats s where s.left_at is null), 0)
         + coalesce((select sum(r.bet) from public.casino_rounds r where r.status = 'open'), 0)
         + (select chips from sports) as chips)
  select jsonb_build_object(
    'net', coalesce((select sum(net) from g), 0) - (select chips from out),
    'by_game', coalesce((select jsonb_object_agg(game, net - case when game = 'sportsbook' then (select chips from sports) else 0 end) from g), '{}'::jsonb));
$$;

-- Close a waiting bet that didn't go in: the stake goes back, once (the ledger's own unique index on the ticket number).
create or replace function public.casino_sports_ask_close(p_id bigint, p_outcome text, p_why text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare a public.casino_sports_asks;
begin
  update public.casino_sports_asks set decided_at = clock_timestamp(), outcome = p_outcome, why = p_why
   where id = p_id and decided_at is null returning * into a;
  if a.id is null then return false; end if;
  if a.hold is not null then
    perform public.casino_apply(a.user_id, 'sportsbook', a.stake, jsonb_build_object('ticket', a.hold, 'stake', a.stake, 'refund', true, 'live', true));
  end if;
  return true;
end $$;

-- The program on the Mac stopped with bets waiting: after a minute they're off and the stakes are back.
create or replace function public.casino_sports_asks_expire()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id, user_id from public.casino_sports_asks where decided_at is null and asked_at < clock_timestamp() - interval '60 seconds' order by id loop
    begin
      perform 1 from public.casino_wallets where user_id = r.user_id for update;
      if public.casino_sports_ask_close(r.id, 'late') then n := n + 1; end if;
    exception when others then raise warning 'casino_sports_asks_expire %: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end $$;

create or replace function public.casino_sports_feed_tick()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  begin perform public.casino_sports_asks_expire(); exception when others then raise warning 'casino_sports_asks_expire: %', sqlerrm; end;
  n := public.casino_sports_read((select per_tick from public.casino_sports_cfg where id), 6000, 20000);
  if n < 0 then return 0; end if;
  insert into public.casino_sports_beat as b (part, at) values ('tick', clock_timestamp()) on conflict (part) do update set at = excluded.at;
  -- a final this read confirmed pays now, not a minute from now
  begin perform public.casino_sports_settle(); exception when others then raise warning 'casino_sports_settle: %', sqlerrm; end;
  return n;
end $$;

-- Ask for an in-game bet: one game, one pick, the line and price on the page. Takes the stake; it comes back if the bet doesn't go in.
--   {ok: true, ask}                                 waiting (or, for a key already used, what became of it)
--   {ok: false, reason: 'changed', open, line, price}   not at that price any more
create or replace function public.casino_sports_live_bet(p_game bigint, p_market text, p_pick text, p_line numeric, p_price int, p_stake bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u uuid := public.casino_require_loser(); c public.casino_sports_cfg; t timestamptz; r record; q record; shut text; tid bigint;
  g public.casino_sports_games; v public.casino_sports_live; a public.casino_sports_asks; pays_ bigint;
begin
  if p_key is null or p_game is null or p_market is null or p_pick is null or p_price is null or p_stake is null or p_stake < 1 or abs(p_price) < 100 then
    raise exception 'casino: that bet is missing something' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = u for update;   -- one at a time per player
  t := clock_timestamp();
  select * into a from public.casino_sports_asks where user_id = u and key = p_key;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_sports_ask_view(a)); end if;
  for r in select id from public.casino_sports_asks where user_id = u and decided_at is null and asked_at < t - interval '45 seconds' loop
    perform public.casino_sports_ask_close(r.id, 'late');
  end loop;
  if exists (select 1 from public.casino_sports_asks where user_id = u and decided_at is null) then
    raise exception 'casino: One live bet at a time. The last one is still going in.' using errcode = 'P0001';
  end if;
  -- the same rule as before a game: a bonus gets played at the tables first
  if exists (select 1 from public.casino_promo_offers x where x.user_id = u and x.settled_at is null and x.wager_until > now()) then
    raise exception 'casino: play your bonus at the tables first. Sports bets open up when its clock runs out.' using errcode = 'P0001';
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
  if public.casino_sports_sure_win(u, p_game, jsonb_build_object('market', p_market, 'pick', p_pick, 'line', p_line, 'stake', p_stake, 'pays', pays_)) then
    raise exception 'casino: with your other bet on this game you''d win no matter what. The house passes. A smaller bet is fine.' using errcode = 'P0001';
  end if;
  -- the ordinary bet rules: whole chips, the room's minimum and maximum, covered by the balance
  tid := nextval('public.casino_sports_tickets_id_seq');
  perform public.casino_take_bet(u, 'sportsbook', p_stake, jsonb_build_object('ticket', tid, 'legs', 1, 'live', true));
  insert into public.casino_sports_asks (user_id, key, game_id, market, pick, line, price, stake, home_score, away_score, asked_at, hold)
  values (u, p_key, p_game, p_market, p_pick, p_line, p_price, p_stake, v.home_score, v.away_score, t, tid) returning * into a;
  return jsonb_build_object('ok', true, 'ask', public.casino_sports_ask_view(a), 'balance', (select balance from public.casino_wallets where user_id = u));
end $$;

-- Decide the bets whose wait is over, on a read made after it. Runs with every push. Nothing the player does during the
-- wait can change the answer: the stake is already in, and only the score, the line, the price and the feed are looked at.
create or replace function public.casino_sports_live_decide()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record; c public.casino_sports_cfg; a public.casino_sports_asks; g public.casino_sports_games; v public.casino_sports_live; q record;
  t timestamptz; res text; msg text; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_sports_live')) then return 0; end if;
  select * into c from public.casino_sports_cfg where id;
  for r in select id, user_id from public.casino_sports_asks where decided_at is null and asked_at <= clock_timestamp() - make_interval(secs => c.live_delay) order by id loop
    begin
      res := null; msg := null;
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
        elsif a.hold is null then res := 'late';          -- asked before the stake was taken up front
        else
          begin
            -- its own key: a pregame slip sent with the same one meanwhile can't get in its way
            insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at, live)
            values (a.hold, a.user_id, gen_random_uuid(), a.stake, public.casino_sports_payout(a.stake, array[a.price]), t,
                    jsonb_build_object('home', a.home_score, 'away', a.away_score, 'detail', g.detail));
            insert into public.casino_sports_legs (ticket_id, game_id, market, pick, line, price, kickoff, home_id, away_id)
            values (a.hold, a.game_id, a.market, a.pick, a.line, a.price, g.start_at, g.home_id, g.away_id);
            update public.casino_sports_asks set decided_at = clock_timestamp(), outcome = 'placed', ticket_id = a.hold where id = a.id;
            res := 'placed';
          exception when others then
            res := 'refused'; msg := left(regexp_replace(sqlerrm, '^casino: ', ''), 200);
          end;
        end if;
      end if;
      if res <> 'placed' then perform public.casino_sports_ask_close(a.id, res, msg); end if;
      n := n + 1;
    exception when others then
      raise warning 'casino_sports_live_decide %: %', r.id, sqlerrm;      -- still waiting; the next push or the minute tick closes it
    end;
  end loop;
  return n;
end $$;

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
end $$;

-- ---------------------------------------------------------------- who may call what
revoke execute on function public.casino_sports_priced(public.casino_sports_games) from public, anon, authenticated;
revoke execute on function public.casino_sports_quote(public.casino_sports_games, text, text) from public, anon, authenticated;
revoke execute on function public.casino_sports_refs_push(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_sports_price_health(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_sure_win(uuid, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_sports_legs_trg() from public, anon, authenticated;
revoke execute on function public.casino_sports_ask_close(bigint, text, text) from public, anon, authenticated;
revoke execute on function public.casino_sports_asks_expire() from public, anon, authenticated;
revoke execute on function public.casino_sports_feed_tick() from public, anon, authenticated;
revoke execute on function public.casino_sports_live_decide() from public, anon, authenticated;
revoke execute on function public.casino_riding(uuid) from public, anon, authenticated;
revoke execute on function public.casino_house() from public, anon, authenticated;
revoke execute on function public.casino_sports_state() from public, anon;
revoke execute on function public.casino_sports_live_bet(bigint, text, text, numeric, int, bigint, uuid) from public, anon;
grant execute on function public.casino_house() to service_role;
grant execute on function public.casino_sports_refs_push(jsonb) to service_role;
grant execute on function public.casino_sports_price_health(timestamptz) to service_role;
grant execute on function public.casino_sports_state() to authenticated;
grant execute on function public.casino_sports_live_bet(bigint, text, text, numeric, int, bigint, uuid) to authenticated;
