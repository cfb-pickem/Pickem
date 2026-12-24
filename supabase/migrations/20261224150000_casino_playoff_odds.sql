-- Bets on who wins our own pick'em playoffs (Charlie, 2026-12-23: "let people bet picky bucks on live odds as to who
-- will win our pickem playoffs"). docs/casino.md "Who wins the pick'em playoffs" has it in words.
--   * Prices are computed here from what every member can already see: graded games, revealed picks
--     (picks_revealed_for_game, the site's one reveal rule), live scores, betting lines. casino_title_input() is the only
--     function that touches picks, and it never sees, counts or hints at a hidden one: a game whose picks are hidden is
--     the same coin flip for everybody. Same model as the leaderboard's "Chance to Win" (js/playoffWinOdds.js), worked
--     out exactly instead of simulated.
--   * Still in the playoffs: you may bet only on yourself. Out: on anybody.
--   * No bets from 10 minutes before a playoff kickoff until that game is graded and 5 minutes have passed, nor for 5
--     minutes after any fact changes (a result, a pick, a correction), nor once it's as good as decided.
--   * Pays on the graded games plus the league's playoff tiebreakers, the same champion for 30 minutes running. A tie
--     nothing breaks waits 48 hours for the commissioner's word (casino_title.call_team), then pays as a dead heat.
--   * It only reads the pick'em's tables. Nothing here writes to picks, games, seeds, lines or standings.
--   * Off: update casino_title_cfg set enabled = false (tools/casino/title.sh off). Open bets still settle.
-- Shared by every "future" (one question, several answers, one winner): casino_future_bets, casino_future_place(),
-- casino_future_settle(). A future is an ordinary casino_sports_tickets row without game legs, so riding, the house card,
-- VIP, the Lord, the ledger's one-debit-one-credit index and the open-bet limit all count it already.
-- Additive: new tables and functions; casino_sports_state, _health, _heal and cron_minute_tick replaced.

create table if not exists public.casino_future_bets (
  ticket_id bigint primary key references public.casino_sports_tickets(id) on delete cascade,
  source    text not null,             -- 'title': our playoffs
  market    text not null,             -- which question (the season)
  pick      text not null,             -- which answer (the team_id)
  title     text not null,
  label     text not null,
  price     int not null check (abs(price) >= 100),
  result    text check (result in ('win', 'lose', 'void')),
  ties      int not null default 1 check (ties between 1 and 20),   -- how many share the win
  why       text,
  graded_at timestamptz
);
create index if not exists casino_future_bets_open on public.casino_future_bets (source, market) where result is null;

create table if not exists public.casino_title_cfg (
  id            boolean primary key default true check (id),
  enabled       boolean not null default false,
  first_season  int not null default 2026,
  margin        numeric not null default 0.025,    -- added to every contender's chance
  min_chance    numeric not null default 0.02,     -- longer shots than this have no price
  max_chance    numeric not null default 0.93,     -- a contender past this: decided enough, no bets on anyone
  close_minutes int not null default 10,           -- before a playoff kickoff, when picks show
  hold_minutes  int not null default 5,            -- after any fact changes
  pay_minutes   int not null default 30,           -- the same champion for this long before anyone is paid
  flip_hours    int not null default 48,           -- how long an unbreakable tie waits for the commissioner
  void_days     int not null default 30            -- no champion this long after the last playoff kickoff: refunds
);
insert into public.casino_title_cfg (id) values (true) on conflict (id) do nothing;

-- One row per season: when the facts last changed, who the champion is and since when.
create table if not exists public.casino_title (
  season      int primary key,
  facts       text,                     -- md5 of everything but the live score
  facts_at    timestamptz not null default now(),
  tick_at     timestamptz,
  champs      bigint[],                 -- as the graded games have it now; more than one = a tie nothing breaks
  champs_at   timestamptz,              -- since when it has read exactly that
  call_team   bigint,                   -- the commissioner's word (tools/casino/title.sh champion)
  paid        bigint[],                 -- who bets were paid on; '{}' = refunded, no champion
  paid_at     timestamptz
);

do $$ declare t text; begin
  foreach t in array array['casino_future_bets', 'casino_title_cfg', 'casino_title'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to service_role', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- futures: the money, for any source

-- Write one future bet. The caller has the player signed in, the price checked and the question open. Same key, same ticket.
-- p_answers: every answer still possible, one that nobody offers included.
create or replace function public.casino_future_place(p_uid uuid, p_key uuid, p_stake bigint, p_source text, p_market text,
  p_pick text, p_title text, p_label text, p_price int, p_answers text[])
returns bigint language plpgsql security definer set search_path = public as $$
declare c public.casino_sports_cfg; tid bigint; pays_ bigint;
begin
  if p_key is null or p_stake is null or p_stake < 1 or p_price is null or abs(p_price) < 100 then
    raise exception 'casino: that bet is missing something' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = p_uid for update;   -- one at a time per player
  select id into tid from public.casino_sports_tickets where user_id = p_uid and key = p_key;
  if tid is not null then return tid; end if;
  select * into c from public.casino_sports_cfg where id;
  if exists (select 1 from public.casino_promo_offers x where x.user_id = p_uid and x.settled_at is null and x.wager_until > now()) then
    raise exception 'casino: play your bonus at the tables first. Sports bets open up when its clock runs out.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.casino_sports_tickets where user_id = p_uid and status = 'open') >= c.max_open then
    raise exception 'casino: % open tickets is the limit. Let some of them lose first.', c.max_open using errcode = 'P0001';
  end if;
  pays_ := public.casino_sports_payout(p_stake, array[p_price]);
  -- all of a player's open bets on one question together: many small tickets are still one big one
  if pays_ + coalesce((select sum(t.pays) from public.casino_sports_tickets t join public.casino_future_bets f on f.ticket_id = t.id
                        where t.user_id = p_uid and t.status = 'open' and f.source = p_source and f.market = p_market), 0) > c.max_payout then
    raise exception 'casino: your bets here can pay % at most, all together. Lower the bet.', to_char(c.max_payout, 'FM999,999,999,999') using errcode = 'P0001';
  end if;
  -- prices move, so somebody could cover every answer over a few days and win whatever happens. Not here.
  if (with q as (select f.pick, t.pays, t.stake from public.casino_sports_tickets t join public.casino_future_bets f on f.ticket_id = t.id
                  where t.user_id = p_uid and t.status = 'open' and f.source = p_source and f.market = p_market
                 union all select p_pick, pays_, p_stake)
      select min(coalesce((select sum(q.pays) from q where q.pick = a), 0)) >= (select sum(q.stake) from q) from unnest(p_answers) a) then
    raise exception 'casino: with your other bets here, that one can''t lose. Pick a side.' using errcode = 'P0001';
  end if;
  tid := nextval('public.casino_sports_tickets_id_seq');
  perform public.casino_take_bet(p_uid, 'sportsbook', p_stake, jsonb_build_object('ticket', tid, 'legs', 1, 'future', p_source));
  insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at) values (tid, p_uid, p_key, p_stake, pays_, clock_timestamp());
  insert into public.casino_future_bets (ticket_id, source, market, pick, title, label, price)
  values (tid, p_source, p_market, p_pick, left(p_title, 120), left(p_label, 80), p_price);
  return tid;
end $$;

-- Close one future bet and pay it, once. p_ties: how many answers share the win (a dead heat pays that share).
create or replace function public.casino_future_settle(p_ticket bigint, p_result text, p_ties int default 1, p_why text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare k public.casino_sports_tickets; amt bigint; uid uuid;
begin
  select user_id into uid from public.casino_sports_tickets where id = p_ticket;
  perform 1 from public.casino_wallets where user_id = uid for update;      -- wallet first, like placing one
  select * into k from public.casino_sports_tickets where id = p_ticket and status = 'open' for update;
  if k.id is null or p_result is null or p_result not in ('win', 'lose', 'void')
     or not exists (select 1 from public.casino_future_bets where ticket_id = p_ticket and result is null) then return false; end if;
  update public.casino_future_bets set result = p_result, ties = greatest(1, p_ties), why = p_why, graded_at = clock_timestamp() where ticket_id = p_ticket;
  amt := case p_result when 'void' then k.stake when 'win' then k.pays / greatest(1, p_ties) else 0 end;   -- rounded down
  update public.casino_sports_tickets set status = case p_result when 'void' then 'refunded' when 'win' then 'won' else 'lost' end,
    payout = case when p_result <> 'lose' then amt else payout end, settled_at = clock_timestamp() where id = k.id;
  if amt > 0 then
    perform public.casino_apply(k.user_id, 'sportsbook', amt, jsonb_build_object('ticket', k.id, 'stake', k.stake)
      || case when p_result = 'void' then '{"refund": true}'::jsonb else '{}' end);
  end if;
  return true;
end $$;

-- A player's own future bets: open ones, and the last 20 settled.
create or replace function public.casino_future_tickets(p_uid uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'source', x.source, 'market', x.market, 'pick', x.pick, 'title', x.title, 'label', x.label,
      'price', x.price, 'stake', x.stake, 'pays', x.pays, 'status', x.status, 'payout', x.payout, 'ties', x.ties, 'why', x.why,
      'placed_at', x.placed_at, 'settled_at', x.settled_at) order by (x.status = 'open') desc, coalesce(x.settled_at, x.placed_at) desc, x.id desc), '[]'::jsonb)
    from (select t.*, f.source, f.market, f.pick, f.title, f.label, f.price, f.ties, f.why,
                 row_number() over (partition by t.status = 'open' order by t.settled_at desc nulls last, t.id desc) as rn
            from public.casino_sports_tickets t join public.casino_future_bets f on f.ticket_id = t.id where t.user_id = p_uid) x
   where x.status = 'open' or x.rn <= 20;
$$;

-- ---------------------------------------------------------------- the chance to win our playoffs

-- P(the home side covers the league's line) in a game whose picks show. js/playoffWinOdds.js pHomeCover() + js/coverOdds.js:
-- a game being played by score, clock and line; one not started by how far the market has moved off our line.
create or replace function public.casino_title_cover(g public.all_games, p_now timestamptz default now())
returns float8 language plpgsql stable set search_path = public as $$
declare st text := lower(trim(coalesce(g."Status", ''))); ln float8 := g.line; lv float8 := g.line_live; f float8 := 1; per int := g."Period";
  x text[]; expect float8; p float8 := 0.5;
begin
  if (st in ('in_progress', 'in progress', 'inprogress', 'in', 'live')
      or (st not in ('final', 'scheduled', 'pre', 'postponed', 'canceled', 'cancelled', '') and per >= 1))
     and ln is not null and g."HomePts" is not null and g."AwayPts" is not null then
    if per >= 5 then f := 0.05;
    elsif per >= 1 then
      x := regexp_match(trim(coalesce(g."Clock", '')), '^(\d+):(\d{2})$');
      f := least(1, greatest(0, ((4 - per) * 15 + coalesce(least(15, x[1]::float8 + x[2]::float8 / 60), 7.5)) / 60));
    end if;
    if g.line_live_kind = 'inplay' and lv is not null and g.line_live_at > p_now - interval '4 minutes' then expect := ln - lv;
    else expect := g."HomePts" + ln - g."AwayPts" - ln * f; end if;
    p := 0.5 * (1 + erf(expect / greatest(0.8, 15.2 * sqrt(f)) / sqrt(2::float8)));
  elsif g.line_live_kind = 'market' and ln is not null and lv is not null then
    p := 0.5 * (1 + erf((ln - lv) / 15.2 / sqrt(2::float8)));
  end if;
  return least(0.998, greatest(0.002, p));       -- not over until it's graded
end $$;

-- Everything the odds are made of, for one season with four seeds; null without. THE ONLY PLACE HERE THAT READS PICKS, and
-- only through picks_revealed_for_game(). A hidden game is counted, never looked into: not a side, not whether anyone picked.
--   teams [{id, name, seed, pts, reg, bowls, an}], coins / bowl_coins = games nobody can see into yet,
--   games / bowl_games = shown and not graded: {id, p, sides: [1 home, -1 away, 2 either (popped football), 0 none]} by team order
create or replace function public.casino_title_input(p_season int)
returns jsonb language sql stable security definer set search_path = public as $$
  with field as (
    select po.team_id::bigint as id, po.seed, t.team_name as name, (row_number() over (order by po.seed, po.team_id))::int as i
      from public.playoffs po join public.teams t on t.team_id = po.team_id where po.season = p_season),
  g as (
    select a."GameId" as id, a.week, coalesce(a.tiebreaker, false) as tb, a."Start (CT)"::timestamp at time zone 'America/Chicago' as kick,
           lower(trim(a."Home")) as home, lower(trim(a."Away")) as away, lower(trim(a.winner)) as winner,
           coalesce(public.picks_revealed_for_game(a."GameId"), false) as shown, a as row_
      from public.all_games a where a.cfb_season = p_season and (a.picked or a.tiebreaker) and a.week is not null),
  sides as (                                                   -- shown games only
    select g.id, f.i, f.id as team, case when p.jackpot then 2 when lower(trim(p.pick)) = g.home then 1 when lower(trim(p.pick)) = g.away then -1 else 0 end as side,
           g.winner is not null and (coalesce(p.jackpot, false) or lower(trim(p.pick)) = g.winner) as won
      from g join public.picks p on p.game_id = g.id join field f on f.id = p.team_id where g.shown),
  army as (select g.* from g where g.tb and g.home in ('army', 'navy') and g.away in ('army', 'navy') and g.shown and g.winner is not null
             and not coalesce((select x.army_navy_used from public.playoff_autopilot x where x.season = p_season), false) order by g.id limit 1),
  -- how often a pick sides with the majority, from the regular season (js/playoffOdds.js measureAgreement)
  agree as (select case when sum(n) >= 40 then sum(top)::float8 / sum(n) else 0.6 end as a from (
      select greatest(count(*) filter (where s.side = 1), count(*) filter (where s.side = -1)) as top, count(*) filter (where s.side in (1, -1)) as n
        from sides s join g on g.id = s.id where g.week <= 15 and not g.tb and g.winner is not null group by s.id) x where n >= 2),
  bowl as (select g.* from g where g.tb and g.week > 15 and not (g.home in ('army', 'navy') and g.away in ('army', 'navy'))),
  po as (select g.* from g where g.week > 15 and not g.tb),
  open_ as (select g.id, g.tb, g.kick, public.casino_title_cover(g.row_) as p,
                   (select jsonb_agg(coalesce(s.side, 0) order by f.i) from field f left join sides s on s.id = g.id and s.i = f.i) as sides
              from (select * from po union all select * from bowl) g where g.shown and g.winner is null)
  select jsonb_build_object('season', p_season,
    'teams', (select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'seed', f.seed,
        'pts',   (select count(*) from sides s join po on po.id = s.id where s.i = f.i and s.won),
        'reg',   (select count(*) from sides s join g on g.id = s.id where s.i = f.i and s.won and g.week <= 15 and not g.tb),
        'bowls', (select count(*) from sides s join bowl on bowl.id = s.id where s.i = f.i and s.won),
        'an',    (select count(*) from sides s join army on army.id = s.id where s.i = f.i and s.won)) order by f.i) from field f),
    -- the league picks every CFP game, 11 of them. Three weeks after the last one on the board, that was all of them.
    'coins', (select count(*) filter (where not po.shown) + case when max(po.kick) < now() - interval '21 days' then 0 else greatest(0, 11 - count(*)) end from po),
    'missing', (select greatest(0, 11 - count(*)) from po),
    'last_kick', (select max(po.kick) from po),
    'bowl_coins', (select count(*) from bowl where not bowl.shown),
    'agree', (select least(0.98, greatest(0.5, coalesce(a, 0.6))) from agree),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'p', o.p, 'sides', o.sides) order by o.id) from open_ o where not o.tb), '[]'),
    'bowl_games', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'p', o.p, 'sides', o.sides) order by o.id) from open_ o where o.tb), '[]'))
   where (select count(*) from field) = 4;
$$;

-- Who is on top when it ends: the chance of every possible group sharing first place, exactly. Entry m + 1 is the group whose
-- members are the bits of m. A game nobody can see into: one popular side that covers half the time, each player on it with
-- chance p_agree, so given how many popular sides cover, the players' points are independent and add up in closed form.
create or replace function public.casino_title_top(p_base int[], p_coins int, p_agree float8, p_games jsonb)
returns float8[] language plpgsql immutable set search_path = public as $$
declare
  n int := cardinality(p_base); m int := jsonb_array_length(p_games); res float8[] := array_fill(0::float8, array[1 << n]);
  pmf float8[]; cdf float8[]; w float8; wk float8; b int[]; hi int; o int; k int; x int; j int; i int; s int; mask int; side int; home boolean; q float8; bin float8;
  eq float8[]; lt float8[];
begin
  for k in 0..p_coins loop                                     -- k popular sides cover
    wk := 0.5 ^ p_coins * factorial(p_coins)::float8 / (factorial(k) * factorial(p_coins - k))::float8;
    pmf := array_fill(0::float8, array[p_coins + 1]); cdf := pmf;
    for i in 0..k loop for j in 0..p_coins - k loop
      bin := (factorial(k) / (factorial(i) * factorial(k - i)))::float8 * p_agree ^ i * (1 - p_agree) ^ (k - i)
           * (factorial(p_coins - k) / (factorial(j) * factorial(p_coins - k - j)))::float8 * (1 - p_agree) ^ j * p_agree ^ (p_coins - k - j);
      pmf[i + j + 1] := pmf[i + j + 1] + bin;
    end loop; end loop;
    cdf[1] := pmf[1];
    for x in 2..p_coins + 1 loop cdf[x] := cdf[x - 1] + pmf[x]; end loop;
    for o in 0..(1 << m) - 1 loop                              -- every way the shown games can go
      w := wk; b := p_base;
      for j in 0..m - 1 loop
        home := (o >> j) & 1 = 1; q := (p_games->j->>'p')::float8; w := w * case when home then q else 1 - q end;
        for i in 1..n loop
          side := (p_games->j->'sides'->>(i - 1))::int;
          if side = 2 or (side = 1 and home) or (side = -1 and not home) then b[i] := b[i] + 1; end if;
        end loop;
      end loop;
      select max(v) into hi from unnest(b) v;
      for s in hi..hi + p_coins loop                           -- the winning score
        eq := array_fill(0::float8, array[n]); lt := eq;
        for i in 1..n loop
          x := s - b[i];
          if x <= p_coins then eq[i] := pmf[x + 1]; end if;
          lt[i] := case when x < 1 then 0 when x > p_coins then 1 else cdf[x] end;
        end loop;
        for mask in 1..(1 << n) - 1 loop
          q := w;
          for i in 1..n loop
            q := q * case when (mask >> (i - 1)) & 1 = 1 then eq[i] else lt[i] end;
            exit when q = 0;
          end loop;
          if q > 0 then res[mask + 1] := res[mask + 1] + q; end if;
        end loop;
      end loop;
    end loop;
  end loop;
  return res;
end $$;

-- The odds: {p: {team: chance}, champs: [team...]} . Ties go to the league's playoff tiebreakers: Army-Navy (if it didn't set
-- the field), regular season points, the other bowls. champs is set only when nothing is left to play that could matter.
create or replace function public.casino_title_odds(p_in jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  ids bigint[]; pts int[]; reg int[]; an int[]; bw int[]; n int; top float8[]; sub float8[]; p float8[]; alive int[]; s int[]; t int[]; m int; m2 int; i int;
  bg jsonb; last_ jsonb := '[]'; done boolean;
begin
  if p_in is null then return null; end if;
  select array_agg((x->>'id')::bigint order by o), array_agg((x->>'pts')::int order by o), array_agg((x->>'reg')::int order by o),
         array_agg((x->>'an')::int order by o), array_agg((x->>'bowls')::int order by o)
    into ids, pts, reg, an, bw from jsonb_array_elements(p_in->'teams') with ordinality z(x, o);
  n := cardinality(ids); p := array_fill(0::float8, array[n]);
  done := (p_in->>'coins')::int = 0 and jsonb_array_length(p_in->'games') = 0;
  top := public.casino_title_top(pts, (p_in->>'coins')::int, (p_in->>'agree')::float8, p_in->'games');
  for m in 1..(1 << n) - 1 loop
    continue when top[m + 1] = 0;
    select array_agg(g) into s from generate_series(1, n) g where (m >> (g - 1)) & 1 = 1;
    select array_agg(g) into s from unnest(s) g where an[g] = (select max(an[h]) from unnest(s) h);
    select array_agg(g order by g) into s from unnest(s) g where reg[g] = (select max(reg[h]) from unnest(s) h);
    if cardinality(s) = 1 then p[s[1]] := p[s[1]] + top[m + 1]; last_ := last_ || jsonb_build_array(jsonb_build_array(ids[s[1]])); continue; end if;
    -- level on everything but the other bowls
    select coalesce(jsonb_agg(jsonb_build_object('p', x->'p', 'sides', (select jsonb_agg(x->'sides'->(g - 1) order by o) from unnest(s) with ordinality u(g, o)))), '[]')
      into bg from jsonb_array_elements(p_in->'bowl_games') x;
    done := done and (p_in->>'bowl_coins')::int = 0 and jsonb_array_length(bg) = 0;
    select array_agg(bw[g] order by o) into t from unnest(s) with ordinality u(g, o);
    sub := public.casino_title_top(t, (p_in->>'bowl_coins')::int, (p_in->>'agree')::float8, bg);
    for m2 in 1..(1 << cardinality(s)) - 1 loop
      continue when sub[m2 + 1] = 0;
      select array_agg(s[g] order by g) into alive from generate_series(1, cardinality(s)) g where (m2 >> (g - 1)) & 1 = 1;
      foreach i in array alive loop p[i] := p[i] + top[m + 1] * sub[m2 + 1] / cardinality(alive); end loop;
      last_ := last_ || jsonb_build_array((select jsonb_agg(ids[g] order by ids[g]) from unnest(alive) g));
    end loop;
  end loop;
  return jsonb_build_object('p', (select jsonb_object_agg(ids[g], p[g]) from generate_series(1, n) g),
    'champs', case when done and jsonb_array_length(last_) = 1 then last_->0 end);
end $$;

-- The season on the board: the newest one with a playoff field.
create or replace function public.casino_title_season()
returns int language sql stable security definer set search_path = public as $$
  select max(season) from (select season from public.playoffs group by season having count(*) = 4) x
   where season >= (select first_season from public.casino_title_cfg where id);
$$;

-- Everything but the live score, as one short string: a result, a pick that showed, a new game, a correction, a seed.
create or replace function public.casino_title_facts(p_in jsonb)
returns text language sql immutable set search_path = public as $$
  select md5(((p_in - 'games' - 'bowl_games' - 'last_kick') || jsonb_build_object(
    'g', (select jsonb_agg(x - 'p' order by x->>'id') from jsonb_array_elements(p_in->'games') x),
    'b', (select jsonb_agg(x - 'p' order by x->>'id') from jsonb_array_elements(p_in->'bowl_games') x)))::text);
$$;

-- Why there's no betting at this moment, or null when there is. The page and the bet both ask this.
-- p_now is the real clock: now() is when a slow request began, and it must not beat a kickoff.
create or replace function public.casino_title_shut(p_season int, p_in jsonb, p_odds jsonb, p_now timestamptz default clock_timestamp())
returns text language sql stable security definer set search_path = public as $$
  select case
    when not c.enabled or not (select enabled from public.casino_sports_cfg where id) or p_in is null then 'off'
    when s.paid_at is not null or s.call_team is not null or p_odds->'champs' <> 'null'::jsonb
      or (select max(v::float8) from jsonb_each_text(p_odds->'p') e(k, v)) > c.max_chance then 'decided'
    when jsonb_array_length(p_in->'games') + jsonb_array_length(p_in->'bowl_games') > 0 then 'playing'
    when exists (select 1 from public.all_games a where a.cfb_season = p_season and a.week > 15 and (a.picked or a.tiebreaker) and a.winner is null
                    and (a."Start (CT)"::timestamp at time zone 'America/Chicago') <= p_now + make_interval(mins => c.close_minutes)) then 'kickoff'
    when s.season is null or s.facts is distinct from public.casino_title_facts(p_in) or s.facts_at > p_now - make_interval(mins => c.hold_minutes)
      or coalesce(s.tick_at, '-infinity') < p_now - interval '5 minutes' then 'updating'
    end from public.casino_title_cfg c left join public.casino_title s on s.season = p_season where c.id;
$$;

-- One contender's price: the chance plus the house's cut, rounded against the player. Null: not offered.
create or replace function public.casino_title_price(p_chance float8)
returns int language sql stable security definer set search_path = public as $$
  select case when p_chance >= c.min_chance and p_chance <= c.max_chance then public.casino_sports_american(p_chance::numeric + c.margin) end
    from public.casino_title_cfg c where c.id;
$$;

-- The team this player still has in the running, or null: they're out, or never were in.
create or replace function public.casino_title_mine(p_uid uuid, p_odds jsonb)
returns bigint language sql stable security definer set search_path = public as $$
  select t.team_id from public.teams t where t.user_id = p_uid and (p_odds->'p'->>(t.team_id::text))::float8 > 0 order by t.team_id limit 1;
$$;

-- What the page shows. The same for every member but for their own team, balance and limits.
create or replace function public.casino_title_state()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); yr int := public.casino_title_season(); x jsonb; o jsonb; shut text;
begin
  x := public.casino_title_input(yr); o := public.casino_title_odds(x); shut := public.casino_title_shut(yr, x, o);
  return jsonb_build_object('now', clock_timestamp(), 'season', yr, 'shut', shut,
    'balance', (select w.balance from public.casino_wallets w where w.user_id = u),
    'max_payout', (select max_payout from public.casino_sports_cfg where id),
    'mine', public.casino_title_mine(u, o)::text, 'champs', o->'champs',
    'paid', (select to_jsonb(s.paid) from public.casino_title s where s.season = yr),
    'left', (x->>'coins')::int + jsonb_array_length(x->'games'), 'playing', jsonb_array_length(x->'games'),
    'next_at', (select min(a."Start (CT)"::timestamp at time zone 'America/Chicago') from public.all_games a where a.cfb_season = yr and a.week > 15
                   and (a.picked or a.tiebreaker) and a."Start (CT)"::timestamp at time zone 'America/Chicago' > now()),
    'field', case when shut = 'off' then '[]'::jsonb else (select jsonb_agg(jsonb_build_object('id', t->>'id', 'name', t->>'name', 'points', (t->>'pts')::int,
        'p', round(q.p::numeric, 4), 'price', case when shut is distinct from 'decided' then public.casino_title_price(q.p) end) order by q.p desc, (t->>'pts')::int desc, (t->>'seed')::int)
      from jsonb_array_elements(x->'teams') t cross join lateral (select (o->'p'->>(t->>'id'))::float8 as p) q) end);
end $$;

-- Bet on a contender at the price on the page.
--   {ok: true, ticket, balance}, or {ok: false, reason: 'changed', shut, price} with nothing taken
create or replace function public.casino_title_bet(p_pick bigint, p_price int, p_stake bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); yr int; x jsonb; o jsonb; shut text; px int; mine bigint; tid bigint; nm text;
begin
  if p_pick is null or p_price is null or p_stake is null or p_key is null then
    raise exception 'casino: that bet is missing something' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = u for update;     -- everything below is read after the wait
  select id into tid from public.casino_sports_tickets where user_id = u and key = p_key;
  if tid is null then
    yr := public.casino_title_season(); x := public.casino_title_input(yr); o := public.casino_title_odds(x);
    shut := public.casino_title_shut(yr, x, o);
    if shut is not null then return jsonb_build_object('ok', false, 'reason', 'changed', 'shut', shut); end if;
    select t->>'name' into nm from jsonb_array_elements(x->'teams') t where (t->>'id')::bigint = p_pick;
    if nm is null then raise exception 'casino: that team isn''t in the playoffs' using errcode = 'P0001'; end if;
    mine := public.casino_title_mine(u, o);
    if mine <> p_pick then raise exception 'casino: You''re still in it, so you can only bet on yourself.' using errcode = 'P0001'; end if;
    px := public.casino_title_price((o->'p'->>(p_pick::text))::float8);
    if px is distinct from p_price then return jsonb_build_object('ok', false, 'reason', 'changed', 'shut', null, 'price', px); end if;
    tid := public.casino_future_place(u, p_key, p_stake, 'title', yr::text, p_pick::text, 'Wins our playoffs', nm, px,
      (select array_agg(k) from jsonb_each_text(o->'p') e(k, v) where v::float8 > 0));
  end if;
  return jsonb_build_object('ok', true, 'ticket', (select to_jsonb(k) - 'user_id' - 'key' from public.casino_sports_tickets k where k.id = tid),
    'balance', (select balance from public.casino_wallets where user_id = u));
end $$;

-- ---------------------------------------------------------------- every minute: remember the facts, keep the rule, pay

create or replace function public.casino_title_tick(p_now timestamptz default clock_timestamp())
returns int language plpgsql security definer set search_path = public as $$
declare c public.casino_title_cfg; yr int; r record; x jsonb; o jsonb; s public.casino_title; f text; ch bigint[]; pay bigint[]; mine bigint; n int := 0; still boolean;
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_title')) then return 0; end if;
  select * into c from public.casino_title_cfg where id;
  for yr in select public.casino_title_season() union select distinct b.market::int from public.casino_future_bets b where b.source = 'title' and b.result is null loop
    continue when yr is null;
    begin
      x := public.casino_title_input(yr); o := public.casino_title_odds(x);
      f := coalesce(public.casino_title_facts(x), 'no field');
      select array_agg(v::bigint order by v::bigint) into ch from jsonb_array_elements_text(case when jsonb_typeof(o->'champs') = 'array' then o->'champs' else '[]' end) v;
      insert into public.casino_title (season, facts, facts_at) values (yr, f, p_now) on conflict (season) do nothing;
      update public.casino_title t set tick_at = p_now, facts = f, facts_at = case when t.facts is distinct from f then p_now else t.facts_at end,
          champs = ch, champs_at = case when ch is null then null when t.champs is distinct from ch or t.facts is distinct from f then p_now else t.champs_at end
        where t.season = yr returning * into s;
      still := s.facts_at <= p_now - make_interval(mins => c.hold_minutes);     -- a slip that's fixed at once refunds nobody
      -- who to pay on: the commissioner's word, the champion once it has read the same long enough, or everyone in a tie nobody broke
      pay := case when s.paid_at is not null then null
                  when s.champs_at > p_now - make_interval(mins => c.pay_minutes) then null
                  when s.call_team is not null and (s.champs is not null or (x->>'last_kick')::timestamptz < p_now - interval '12 hours') then array[s.call_team]
                  when cardinality(s.champs) = 1 then s.champs
                  when s.champs_at <= p_now - make_interval(hours => c.flip_hours) then s.champs
                  when s.champs is null and (x->>'last_kick')::timestamptz < p_now - make_interval(days => c.void_days) then '{}' end;
      for r in select b.ticket_id, b.pick::bigint as pick, k.user_id from public.casino_future_bets b join public.casino_sports_tickets k on k.id = b.ticket_id
                where b.source = 'title' and b.market = yr::text and b.result is null order by b.ticket_id loop
        begin
          mine := public.casino_title_mine(r.user_id, o);
          if x is null or not o->'p' ? r.pick::text then
            continue when not still;                             -- the seeds were undone or changed
            if public.casino_future_settle(r.ticket_id, 'void', 1, 'The playoff field changed.') then n := n + 1; end if;
          elsif s.champs is null and pay is null and mine <> r.pick and still then     -- they were out when they bet; a correction put them back in
            if public.casino_future_settle(r.ticket_id, 'void', 1, 'You''re back in the playoffs, so this one is off.') then n := n + 1; end if;
          elsif pay is not null then
            if public.casino_future_settle(r.ticket_id, case when pay = '{}' then 'void' when r.pick = any (pay) then 'win' else 'lose' end,
                 greatest(1, cardinality(pay)), case when pay = '{}' then 'No champion was decided.' end) then n := n + 1; end if;
          end if;
        exception when others then raise warning 'casino_title_tick ticket %: %', r.ticket_id, sqlerrm;   -- the rest still settle
        end;
      end loop;
      if pay is not null then update public.casino_title set paid = pay, paid_at = p_now where season = yr; end if;
    exception when others then raise warning 'casino_title_tick season %: %', yr, sqlerrm;
    end;
  end loop;
  return n;
end $$;

-- For the watchdog: what's left for a person. Empty nearly always.
create or replace function public.casino_title_problems(p_now timestamptz default clock_timestamp())
returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when s.paid_at is null and cardinality(s.champs) > 1 then 'the pick''em playoffs ended in a tie nothing breaks: tell the casino who won (tools/casino/title.sh champion <team_id>), or bets pay as a tie 48 hours after the end' end,
    case when s.paid_at is null and exists (select 1 from public.all_games g where g.cfb_season = s.season and g.week > 15 and (g.picked or g.tiebreaker)
           and g.winner is null and (g."Start (CT)"::timestamp at time zone 'America/Chicago') < p_now - interval '2 days') then 'a pick''em playoff game has no result two days after kickoff, so title bets are waiting' end,
    case when s.paid_at < p_now - interval '15 minutes' and s.paid_at > p_now - interval '30 days' and cardinality(s.paid) > 0 and s.champs is distinct from s.paid
           and s.call_team is null then 'the pick''em champion changed after title bets were paid' end,
    case when s.paid_at < p_now - interval '15 minutes' and exists (select 1 from public.casino_future_bets b where b.source = 'title' and b.market = s.season::text and b.result is null)
         then 'title bets are decided but some have not paid' end,
    case when c.enabled and coalesce(s.tick_at, '-infinity') < p_now - interval '30 minutes' then 'the playoff odds have not updated in 30 minutes' end
    ], null)
    from public.casino_title_cfg c join public.casino_title s on s.season = public.casino_title_season() where c.id;
$$;

-- ---------------------------------------------------------------- the sportsbook's own functions, told about futures
-- (copied from their newest versions; only the lines about futures and the title are new)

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
      from public.casino_sports_tickets k where k.user_id = u and k.status = 'open'
       and not exists (select 1 from public.casino_future_bets f where f.ticket_id = k.id)), '[]'::jsonb),
    'settled', coalesce((select jsonb_agg(public.casino_sports_ticket_view(k.id) order by k.settled_at desc, k.id desc)
      from (select x.id, x.settled_at from public.casino_sports_tickets x where x.user_id = u and x.status <> 'open'
               and not exists (select 1 from public.casino_future_bets f where f.ticket_id = x.id)
             order by x.settled_at desc, x.id desc limit 20) k), '[]'::jsonb),
    'futures', public.casino_future_tickets(u));
end $$;
revoke execute on function public.casino_sports_state() from public, anon;
revoke execute on function public.casino_sports_live_state() from public, anon;
revoke execute on function public.casino_sports_live_bet(bigint, text, text, numeric, int, bigint, uuid) from public, anon;
revoke execute on function public.casino_sports_live_health(timestamptz) from public, anon, authenticated;
grant execute on function public.casino_sports_live_push(jsonb) to service_role;
grant execute on function public.casino_sports_live_health(timestamptz) to service_role;
grant execute on function public.casino_sports_state() to authenticated;
grant execute on function public.casino_sports_live_state() to authenticated;
grant execute on function public.casino_sports_live_bet(bigint, text, text, numeric, int, bigint, uuid) to authenticated;

create or replace function public.casino_sports_health(p_now timestamptz default now())
returns jsonb language sql stable security definer set search_path = public as $$
  with h as (select c.enabled,
    (select count(*) from public.casino_sports_tickets where status = 'open') as open,
    (select count(distinct s.ticket_id) from public.casino_sports_legs s join public.casino_sports_tickets t on t.id = s.ticket_id
      where t.status = 'open' and s.result is null and s.kickoff + make_interval(hours => c.overdue_hours) <= p_now)
    -- decided ten minutes ago and still open: the payout itself is failing
    + (select count(*) from public.casino_sports_tickets t where t.status = 'open' and not exists (select 1 from public.casino_future_bets f where f.ticket_id = t.id) and (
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
    ], null) || public.casino_title_problems(p_now)))
    from h;
$$;
revoke execute on function public.casino_sports_health(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_heal() from public, anon, authenticated;
revoke execute on function public.casino_sports_state() from public, anon;
grant execute on function public.casino_sports_health(timestamptz) to service_role;
grant execute on function public.casino_sports_heal() to service_role;
grant execute on function public.casino_sports_state() to authenticated;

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
                                   ('casino-title', 'select public.casino_title_tick()'),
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
  -- the title step has its own clock: the rest of the tick can be fine while it isn't
  if exists (select 1 from public.casino_title where season = public.casino_title_season() and tick_at < clock_timestamp() - interval '5 minutes') then
    n := public.casino_title_tick(); did := did || 'updated the playoff odds'::text;
  end if;
  late := coalesce((select b.at from public.casino_sports_beat b where b.part = 'tick'), '-infinity') < clock_timestamp() - interval '150 seconds';
  if late or over then
    n := public.casino_sports_read(4, 2000, 3000);
    if n > 0 then did := did || ('read ' || n || ' games'); end if;
    n := public.casino_sports_settle() + public.casino_title_tick();
    if n > 0 then did := did || ('settled ' || n || ' bets'); end if;
    h := public.casino_sports_health();
  end if;
  insert into public.casino_sports_beat as b (part, at, note) values ('heal', clock_timestamp(), nullif(array_to_string(did, '; '), ''))
    on conflict (part) do update set at = excluded.at, note = coalesce(excluded.note, b.note);
  return jsonb_build_object('did', to_jsonb(did), 'health', h);
end $$;
revoke execute on function public.casino_sports_heal() from public, anon, authenticated;
revoke execute on function public.casino_sports_state() from public, anon;
grant execute on function public.casino_sports_health(timestamptz) to service_role;
grant execute on function public.casino_sports_heal() to service_role;
grant execute on function public.casino_sports_state() to authenticated;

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
                              'bowlmania-finalize', 'casino-promo-wager-settle', 'casino-sports-settle', 'casino-title',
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
    perform cron.schedule('casino-title', '* * * * *', 'select public.casino_title_tick()');
    perform cron.alter_job(j.jobid, active := false) from cron.job j where j.jobname = 'casino-title';
  end if;
end $$;

-- ---------------------------------------------------------------- who may call what
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'casino\_title\_%' or p.proname like 'casino\_future\_%') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function public.casino_title_state() to authenticated;
grant execute on function public.casino_title_bet(bigint, int, bigint, uuid) to authenticated;
revoke execute on function public.casino_sports_health(timestamptz) from public, anon, authenticated;
revoke execute on function public.casino_sports_heal() from public, anon, authenticated;
revoke execute on function public.casino_sports_state() from public, anon;
grant execute on function public.casino_sports_health(timestamptz) to service_role;
grant execute on function public.casino_sports_heal() to service_role;
grant execute on function public.casino_sports_state() to authenticated;
