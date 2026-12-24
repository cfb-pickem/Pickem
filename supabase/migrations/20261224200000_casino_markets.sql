-- The big board (Charlie, 2026-12-23: "Can we let them bet on anything polymarket can"). Play money only.
-- docs/casino.md "The big board" has it in words. In short:
--   * A small program on the Mac (tools/casino/markets, LaunchAgent com.pickem.markets) reads Polymarket's public
--     questions, order books and results and hands them to casino_mkt_push(). Reads only: no account, key or trade. No model.
--   * What we don't bet on (deaths, war, terror, disasters, sex, crimes, private lives) never gets here: logic.mjs leaves
--     it out. casino_mkt_cats.active, casino_mkt_events.off and casino_mkt_markets.off are the switches on top of that.
--   * Our price: what a side costs to buy on the market plus margin, rounded against the player. Singles only.
--   * A bet waits delay seconds, and so does a cash-out. The stake leaves the wallet when the bet is asked for (no free
--     change of mind) and comes back if it doesn't go in. It goes in only on a read made AFTER the wait with no pause and a
--     price within slack of the one the player saw. slack is smaller than margin, both ways, so hearing news first is worth nothing.
--   * Never both sides of a question. Where exactly one outcome wins, no set of tickets that wins whatever happens;
--     anywhere else one question of an event at a time. One of these on its own is a bet, two could be a sure thing.
--   * Paid only on the market's final result, read the same twice, confirm_minutes apart. A proposed or disputed result
--     isn't one. A split result (50/50) pays that share of the ticket, at most the stake: a full refund would make a favorite
--     worth more than it cost. Pulled or never decided gives the stake back.
--   * An open ticket counts as chips riding at what it cost, less if its chances dropped, never more; as good as lost counts
--     as nothing. Cash-out means chips are never stuck until 2028. So nobody can park chips, and nobody is locked out.
--   * Switch: casino_mkt_cfg.enabled (tools/casino/markets.sh off). Open tickets still settle.
-- Additive: new tables and functions, casino_riding and casino_house replaced (one more line each). Nothing dropped or deleted.

create table if not exists public.casino_mkt_cfg (
  id              boolean primary key default true check (id),
  enabled         boolean not null default false,
  margin          numeric not null default 0.02,   -- added to the chance we charge for, taken off the chance we buy back at
  slack           numeric not null default 0.015,  -- how far a price may move during the wait
  delay           int not null default 8,          -- seconds a bet or a cash-out waits
  fresh           int not null default 20,         -- a read this old (seconds) can still decide a bet
  quote_fresh     int not null default 45,         -- and this old can still start one
  board_fresh     int not null default 900,        -- and this old is still shown on the board
  max_spread      numeric not null default 0.04,
  min_cost        numeric not null default 0.03,   -- longer shots than this, and surer things than max_cost, aren't offered
  max_cost        numeric not null default 0.95,
  close_minutes   int not null default 60,         -- betting stops this long before the listed end (a match: at its start)
  jump            numeric not null default 0.06,   -- a price that moved this much since the last look is news:
  hold_minutes    int not null default 10,         -- no bets on it for this long
  max_stake       bigint not null default 100000,
  max_payout      bigint not null default 1000000,
  max_event       bigint not null default 250000,  -- one player's open stakes on one event
  max_liability   bigint not null default 5000000, -- the most the house can lose on one event, all players
  max_open        int not null default 30,
  confirm_minutes int not null default 10,
  gone_days       int not null default 7,          -- pulled from the market this long: stake back
  late_days       int not null default 60          -- no result this long after its end date: stake back
);
insert into public.casino_mkt_cfg (id) values (true) on conflict (id) do nothing;

create table if not exists public.casino_mkt_cats (key text primary key, label text not null, sort int not null, active boolean not null default true);
insert into public.casino_mkt_cats (key, label, sort) values ('football', 'Football', 1), ('sports', 'Sports', 2), ('screen', 'Movies, TV and music', 3),
  ('politics', 'Politics', 4), ('money', 'Money and business', 5), ('crypto', 'Crypto', 6), ('tech', 'Tech and AI', 7), ('weather', 'Weather', 8),
  ('gaming', 'Gaming', 9), ('culture', 'Pop culture', 10) on conflict (key) do nothing;

create table if not exists public.casino_mkt_events (
  id    text primary key,
  title text not null,
  cat   text not null references public.casino_mkt_cats(key),
  rank  numeric not null default 0,     -- how busy it is, repeats of the same idea pushed down
  one   boolean not null default false, -- exactly one of its outcomes comes in
  off   boolean not null default false  -- our switch
);
create table if not exists public.casino_mkt_markets (
  id           text primary key,
  event_id     text not null references public.casino_mkt_events(id),
  cond         text not null, token text not null,   -- what the question IS: these never change under a ticket
  question     text not null,
  label        text not null default '',             -- its name inside the event ("Lions")
  side0        text not null, side1 text not null,   -- "Yes", "No"
  rule         text not null,
  ends         timestamptz not null,
  starts       timestamptz,                          -- a match: betting closes here
  ord          int not null default 0,
  off          boolean not null default false,       -- our switch
  state        text,                                 -- where its result stands: null, 'proposed', 'disputed'
  result       numeric check (result between 0 and 1),   -- what side0 is worth: 1 won, 0 lost, anything else no clean result
  result_since timestamptz, result_ok_at timestamptz,
  gone_at      timestamptz,                          -- since when the market has no such question any more
  corrected    jsonb
);
create index if not exists casino_mkt_markets_event on public.casino_mkt_markets (event_id);

-- The latest look at each order book. bid and ask are side0's. Unlogged: the program fills it again within minutes.
create unlogged table if not exists public.casino_mkt_prices (
  market_id  text primary key,
  at         timestamptz not null,
  bid        numeric, ask numeric,
  listed     boolean not null default true,  -- false: read only because somebody holds a ticket on it
  shut       text,                           -- why the market itself isn't taking bets
  ref        numeric, ref_at timestamptz,    -- the price a while ago, to notice a jump
  hold_until timestamptz
) with (fillfactor = 60);
create unlogged table if not exists public.casino_mkt_hot (key text primary key, until timestamptz not null);   -- 'e:<event>' or 'm:<market>' somebody is looking at
create table if not exists public.casino_mkt_beat (part text primary key, at timestamptz not null, note text);

create table if not exists public.casino_mkt_tickets (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        uuid not null,
  event_id   text not null references public.casino_mkt_events(id),
  market_id  text not null references public.casino_mkt_markets(id),
  side       smallint not null check (side in (0, 1)),
  price      int not null check (abs(price) >= 100),
  mid        numeric not null,               -- the market's own chance for this side when it was bought
  stake      bigint not null check (stake > 0),
  pays       bigint not null,
  worth      bigint not null check (worth between 0 and stake),   -- what it counts for while it's open
  status     text not null default 'open' check (status in ('open', 'won', 'lost', 'refunded', 'sold')),
  payout     bigint not null default 0,
  why        text,
  placed_at  timestamptz not null default now(),
  settled_at timestamptz,
  -- the bet as the player saw it, whatever happens to the question later
  title text not null, question text not null, label text not null, side_name text not null, rule text not null, ends timestamptz not null,
  cond  text not null, token text not null,
  unique (user_id, key)
);
create index if not exists casino_mkt_tickets_user on public.casino_mkt_tickets (user_id, id desc);
create index if not exists casino_mkt_tickets_open on public.casino_mkt_tickets (market_id) where status = 'open';

-- Bets and cash-outs waiting out the delay, and what became of them. A bet's stake is out of the wallet while it waits.
create table if not exists public.casino_mkt_asks (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        uuid not null,
  kind       text not null check (kind in ('buy', 'sell')),
  market_id  text not null references public.casino_mkt_markets(id),
  side       smallint not null check (side in (0, 1)),
  price      int, stake bigint,              -- buy
  value      bigint,                         -- sell: the cash-out offer the player took
  ticket_no  bigint not null,                -- buy: the number its ticket will have, and has in the ledger already
  ticket_id  bigint references public.casino_mkt_tickets(id),   -- once there is one
  asked_at   timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  outcome    text check (outcome in ('done', 'moved', 'closed', 'late', 'refused')),
  why        text,
  unique (user_id, key)
);
create unique index if not exists casino_mkt_asks_one on public.casino_mkt_asks (user_id) where decided_at is null;
create index if not exists casino_mkt_asks_wait on public.casino_mkt_asks (id) where decided_at is null;

do $$ declare t text; begin
  foreach t in array array['cfg', 'cats', 'events', 'markets', 'prices', 'hot', 'beat', 'tickets', 'asks'] loop
    execute format('alter table public.casino_mkt_%s enable row level security', t);
    execute format('revoke all on public.casino_mkt_%s from public, anon, authenticated', t);
    execute format('grant select on public.casino_mkt_%s to service_role', t);
  end loop;
end $$;
revoke all on sequence public.casino_mkt_tickets_id_seq, public.casino_mkt_asks_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------- prices

-- Why this question can't be bet (or, p_sell, a ticket on it cashed out) at this moment; null when it can.
create or replace function public.casino_mkt_shut(m public.casino_mkt_markets, p public.casino_mkt_prices, t timestamptz, p_fresh int, p_sell boolean default false)
returns text language sql stable security definer set search_path = public as $$
  select case
    when m.id is null or m.gone_at is not null then 'gone'
    when m.result_since is not null or m.state is not null then 'result'
    when m.starts is not null and m.starts <= t then 'started'
    when m.starts is null and m.ends <= t + make_interval(mins => c.close_minutes) then 'closing'
    when not p_sell and (not c.enabled or m.off or not coalesce((select k.active and not e.off from public.casino_mkt_events e
                           join public.casino_mkt_cats k on k.key = e.cat where e.id = m.event_id), false)) then 'off'
    when p.market_id is null or p.at < t - make_interval(secs => p_fresh) then 'stale'
    when p.shut is not null then 'paused'
    when not p_sell and not p.listed then 'off'
    when p.hold_until > t then 'moving'
  end from public.casino_mkt_cfg c where c.id;
$$;

-- One side's price and chance. No row: too wide, too thin, or as good as decided.
create or replace function public.casino_mkt_quote(p public.casino_mkt_prices, p_side int)
returns table (price int, chance numeric, mid numeric) language sql stable security definer set search_path = public as $$
  select public.casino_sports_american(q.cost + c.margin), q.cost + c.margin, case p_side when 0 then (p.bid + p.ask) / 2 else 1 - (p.bid + p.ask) / 2 end
    from (select case p_side when 0 then p.ask when 1 then 1 - p.bid end as cost) q, public.casino_mkt_cfg c
   where c.id and p.ask > p.bid and p.ask - p.bid <= c.max_spread and q.cost between c.min_cost and c.max_cost;
$$;

-- What the house pays for an open ticket right now: what the market pays for that side, minus the margin. Null: no offer.
create or replace function public.casino_mkt_cash(k public.casino_mkt_tickets, p public.casino_mkt_prices)
returns bigint language sql stable security definer set search_path = public as $$
  select floor(k.pays * (b.bid - c.margin))::bigint
    from (select case k.side when 0 then p.bid else 1 - p.ask end as bid) b, public.casino_mkt_cfg c
   where c.id and k.status = 'open' and b.bid between 0.03 and 0.97 and floor(k.pays * (b.bid - c.margin)) >= 1;
$$;

-- ---------------------------------------------------------------- what the page asks for

-- Somebody is here (the program looks more often), and maybe at something in particular.
create or replace function public.casino_mkt_look(p_key text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.casino_mkt_beat as b (part, at) values ('page', clock_timestamp())
    on conflict (part) do update set at = excluded.at where b.at < excluded.at - interval '20 seconds';
  if p_key is not null then
    insert into public.casino_mkt_hot as h (key, until) values (p_key, clock_timestamp() + interval '60 seconds')
      on conflict (key) do update set until = excluded.until where h.until < excluded.until - interval '20 seconds';
  end if;
end $$;

-- Every outcome on the board right now.
create or replace function public.casino_mkt_live(t timestamptz)
returns table (event_id text, title text, cat text, rank numeric, market_id text, question text, label text, side0 text, side1 text, ends timestamptz, starts timestamptz, at timestamptz, mid numeric)
language sql stable security definer set search_path = public as $$
  select e.id, e.title, e.cat, e.rank, m.id, m.question, m.label, m.side0, m.side1, m.ends, m.starts, p.at, (p.bid + p.ask) / 2
    from public.casino_mkt_prices p
    join public.casino_mkt_markets m on m.id = p.market_id
    join public.casino_mkt_events e on e.id = m.event_id and not e.off
    join public.casino_mkt_cats k on k.key = e.cat and k.active
    cross join public.casino_mkt_cfg c
   where c.id and c.enabled and p.listed and p.shut is null and not m.off and m.gone_at is null and m.result_since is null and m.state is null
     and p.at > t - make_interval(secs => c.board_fresh) and p.ask > p.bid and p.ask - p.bid <= c.max_spread
     and (p.ask between c.min_cost and c.max_cost or 1 - p.bid between c.min_cost and c.max_cost)
     and case when m.starts is not null then m.starts > t else m.ends > t + make_interval(mins => c.close_minutes) end;
$$;

-- Events as cards: the title, when it ends, and its three likeliest outcomes.
create or replace function public.casino_mkt_cards(p_ids text[], t timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.card order by array_position(p_ids, x.event_id)), '[]'::jsonb) from (
    select l.event_id, jsonb_build_object('id', l.event_id, 'title', min(l.title), 'cat', min(l.cat), 'ends', max(l.ends), 'starts', min(l.starts), 'n', count(*),
        'top', to_jsonb((array_agg(jsonb_build_object('m', l.market_id, 'label', l.label, 'side0', l.side0, 'side1', l.side1, 'pct', round(l.mid * 100))
                 order by l.mid desc, l.market_id))[1:3])) as card
      from public.casino_mkt_live(t) l where l.event_id = any(p_ids) group by l.event_id) x;
$$;

-- The front: a few good ones, never the whole pile.
create or replace function public.casino_mkt_board()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz := clock_timestamp(); u uuid := public.casino_require_loser(); r jsonb;
begin
  perform public.casino_mkt_look();
  with ev as materialized (
    select l.event_id, min(l.cat) as cat, max(l.rank) as rank, max(coalesce(l.starts, l.ends)) as ends, count(*) as n, max(l.at) as at
      from public.casino_mkt_live(t) l group by l.event_id),
  ranked as (select ev.*, row_number() over (partition by cat order by rank desc, event_id) as nth from ev),
  ball as (select event_id, rank from ranked where cat = 'football' order by rank desc, event_id limit 4),
  hot as (select event_id, rank from ranked where cat <> 'football' and nth <= 2 order by rank desc, event_id limit 8),
  soon as (select event_id, ends from (select r2.*, row_number() over (partition by cat order by rank desc, event_id) as k from ranked r2
              where ends < t + interval '4 days' and event_id not in (select event_id from hot union all select event_id from ball)) z where k <= 2 order by ends, event_id limit 6)
  select jsonb_build_object('now', t, 'on', (select enabled from public.casino_mkt_cfg where id),
    'balance', (select w.balance from public.casino_wallets w where w.user_id = u),
    'checked', (select max(at) from ev), 'total', (select coalesce(sum(n), 0) from ev), 'events', (select count(*) from ev),
    'cats', (select coalesce(jsonb_agg(jsonb_build_object('key', k.key, 'label', k.label, 'n', (select count(*) from ev where ev.cat = k.key)) order by k.sort)
                filter (where exists (select 1 from ev where ev.cat = k.key)), '[]'::jsonb) from public.casino_mkt_cats k where k.active),
    'front', jsonb_build_array(
      jsonb_build_object('title', 'Football', 'events', public.casino_mkt_cards((select array_agg(event_id order by rank desc, event_id) from ball), t)),
      jsonb_build_object('title', 'Popular right now', 'events', public.casino_mkt_cards((select array_agg(event_id order by rank desc, event_id) from hot), t)),
      jsonb_build_object('title', 'Ending soon', 'events', public.casino_mkt_cards((select array_agg(event_id order by ends, event_id) from soon), t)))) into r;
  return r;
end $$;

-- One shelf, or a search across all of them. Twenty at a time.
create or replace function public.casino_mkt_find(p_cat text default null, p_q text default null, p_skip int default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz := clock_timestamp(); ids text[]; words text[]; skip_ int := least(greatest(coalesce(p_skip, 0), 0), 2000);
begin
  perform public.casino_require_loser();
  perform public.casino_mkt_look();
  words := array(select '%' || replace(replace(replace(x, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                   from regexp_split_to_table(left(lower(btrim(coalesce(p_q, ''))), 60), '\s+') x where x <> '' limit 6);
  if coalesce(p_cat, '') = '' and cardinality(words) = 0 then return jsonb_build_object('events', '[]'::jsonb, 'more', false); end if;
  select array_agg(z.event_id order by z.rank desc, z.event_id) into ids from (
    select l.event_id, max(l.rank) as rank from public.casino_mkt_live(t) l
     where (coalesce(p_cat, '') = '' or l.cat = p_cat)
       and (cardinality(words) = 0 or lower(l.title || ' ' || l.question || ' ' || l.label || ' ' || l.side0 || ' ' || l.side1) like all (words))
     group by l.event_id order by 2 desc, 1 offset skip_ limit 21) z;
  return jsonb_build_object('events', public.casino_mkt_cards(ids[1:20], t), 'more', coalesce(cardinality(ids), 0) > 20);
end $$;

-- One event with every outcome that has a price. Asked every few seconds while it's open; the rules only the first time.
create or replace function public.casino_mkt_event(p_id text, p_full boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz := clock_timestamp(); u uuid := public.casino_require_loser(); c public.casino_mkt_cfg; r jsonb;
begin
  select * into c from public.casino_mkt_cfg where id;
  if exists (select 1 from public.casino_mkt_events where id = p_id) then perform public.casino_mkt_look('e:' || p_id); end if;
  select jsonb_build_object('now', t, 'on', c.enabled, 'max_stake', c.max_stake, 'max_payout', c.max_payout,
      'balance', (select w.balance from public.casino_wallets w where w.user_id = u),
      'id', e.id, 'title', e.title, 'cat', e.cat, 'outcomes', coalesce((
        select jsonb_agg(x.o order by x.mid desc, x.id) from (
          select m.id, l.mid, jsonb_build_object('m', m.id, 'label', m.label, 'question', m.question, 'side0', m.side0, 'side1', m.side1, 'ends', m.ends, 'starts', m.starts,
              'pct', round(l.mid * 100), 'p0', q0.price, 'p1', q1.price, 'shut', public.casino_mkt_shut(m, p, t, c.quote_fresh), 'at', p.at)
              || case when p_full then jsonb_build_object('rule', m.rule) else '{}' end as o
            from public.casino_mkt_live(t) l
            join public.casino_mkt_markets m on m.id = l.market_id join public.casino_mkt_prices p on p.market_id = m.id
            left join lateral public.casino_mkt_quote(p, 0) q0 on true left join lateral public.casino_mkt_quote(p, 1) q1 on true
           where l.event_id = e.id order by l.mid desc, m.id limit 40) x), '[]'::jsonb))
    into r from public.casino_mkt_events e where e.id = p_id;
  return coalesce(r, jsonb_build_object('now', t, 'on', c.enabled, 'id', p_id, 'outcomes', '[]'::jsonb));
end $$;

create or replace function public.casino_mkt_ticket_view(p_id bigint, p_full boolean default false)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', k.id, 'title', k.title, 'question', k.question, 'label', k.label, 'side', k.side, 'side_name', k.side_name, 'price', k.price,
      'stake', k.stake, 'pays', k.pays, 'status', k.status, 'payout', k.payout, 'why', k.why, 'placed_at', k.placed_at, 'settled_at', k.settled_at)
    || case when k.status = 'open' then jsonb_build_object('ends', m.ends, 'starts', m.starts, 'state', case when m.result_since is not null then 'final' else m.state end, 'gone', m.gone_at is not null,
      'worth', k.worth, 'pct', case when p.bid is not null and p.ask is not null then round(100 * case k.side when 0 then (p.bid + p.ask) / 2 else 1 - (p.bid + p.ask) / 2 end) end,
      'cash', case when public.casino_mkt_shut(m, p, clock_timestamp(), c.board_fresh, true) is null then public.casino_mkt_cash(k, p) end, 'cash_at', p.at) else '{}' end
    || case when p_full then jsonb_build_object('rule', k.rule) else '{}' end
    from public.casino_mkt_tickets k join public.casino_mkt_markets m on m.id = k.market_id
    left join public.casino_mkt_prices p on p.market_id = k.market_id cross join public.casino_mkt_cfg c
   where k.id = p_id and c.id;
$$;

create or replace function public.casino_mkt_ask_view(a public.casino_mkt_asks)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when a.id is null then null else jsonb_build_object('key', a.key, 'kind', a.kind, 'market', a.market_id, 'side', a.side, 'price', a.price, 'stake', a.stake, 'value', a.value,
    'outcome', case when a.decided_at is null and a.asked_at < clock_timestamp() - interval '45 seconds' then 'late' else a.outcome end, 'why', a.why,
    'wait', greatest(0, ceil(extract(epoch from a.asked_at - clock_timestamp())) + (select delay from public.casino_mkt_cfg where id)),
    'ticket', case when a.ticket_id is not null then public.casino_mkt_ticket_view(a.ticket_id) end) end;
$$;

-- My tickets, my chips, and what became of my last ask. p_ticket: the one I'm looking at (its rule, and a fresh price).
create or replace function public.casino_mkt_state(p_ticket bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); t timestamptz := clock_timestamp(); a public.casino_mkt_asks; mk text;
begin
  select k.market_id into mk from public.casino_mkt_tickets k where k.id = p_ticket and k.user_id = u and k.status = 'open';
  perform public.casino_mkt_look('m:' || mk);
  perform public.casino_mkt_late(u);
  select * into a from public.casino_mkt_asks where user_id = u and asked_at > t - interval '3 minutes' order by id desc limit 1;
  return jsonb_build_object('now', t, 'on', (select enabled from public.casino_mkt_cfg where id),
    'balance', (select w.balance from public.casino_wallets w where w.user_id = u), 'ask', public.casino_mkt_ask_view(a),
    'open', coalesce((select jsonb_agg(public.casino_mkt_ticket_view(k.id, k.id = p_ticket) order by k.id desc) from public.casino_mkt_tickets k where k.user_id = u and k.status = 'open'), '[]'::jsonb),
    'settled', coalesce((select jsonb_agg(public.casino_mkt_ticket_view(k.id) order by k.settled_at desc, k.id desc)
      from (select x.id, x.settled_at from public.casino_mkt_tickets x where x.user_id = u and x.status <> 'open' order by x.settled_at desc, x.id desc limit 20) k), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- betting

-- The limits, checked when a bet is asked for (a bet that waits is counted, and nothing the player does can undo it).
create or replace function public.casino_mkt_limits(p_uid uuid, p_event text, p_stake bigint, p_pays bigint)
returns void language plpgsql stable security definer set search_path = public as $$
declare c public.casino_mkt_cfg; mine bigint; risk bigint; n int;
begin
  select * into c from public.casino_mkt_cfg where id;
  if not c.enabled then raise exception 'casino: the big board is closed right now' using errcode = 'P0001'; end if;
  -- a bonus has to be bet within minutes; this could sit for months and come back
  if exists (select 1 from public.casino_promo_offers x where x.user_id = p_uid and x.settled_at is null and x.wager_until > now()) then
    raise exception 'casino: play your bonus at the tables first. These bets open up when its clock runs out.' using errcode = 'P0001';
  end if;
  if p_stake > c.max_stake then raise exception 'casino: % is the most on one of these', to_char(c.max_stake, 'FM999,999,999,999') using errcode = 'P0001'; end if;
  if p_pays > c.max_payout then raise exception 'casino: one ticket pays % at most. Lower the bet.', to_char(c.max_payout, 'FM999,999,999,999') using errcode = 'P0001'; end if;
  select count(*), coalesce(sum(stake) filter (where event_id = p_event), 0) into n, mine from public.casino_mkt_tickets where user_id = p_uid and status = 'open';
  if n >= c.max_open then raise exception 'casino: % open tickets is the limit. Cash one out first.', c.max_open using errcode = 'P0001'; end if;
  if mine + p_stake > c.max_event then raise exception 'casino: % is the most you can have on one question', to_char(c.max_event, 'FM999,999,999,999') using errcode = 'P0001'; end if;
  select coalesce(sum(pays - stake), 0) into risk from public.casino_mkt_tickets where event_id = p_event and status = 'open';
  risk := risk + coalesce((select sum(public.casino_sports_payout(a.stake, array[a.price]) - a.stake) from public.casino_mkt_asks a
                             join public.casino_mkt_markets m on m.id = a.market_id and m.event_id = p_event where a.decided_at is null and a.kind = 'buy'), 0);
  if risk + p_pays - p_stake > c.max_liability then raise exception 'casino: Picky has all he can handle on that one. Try a smaller bet.' using errcode = 'P0001'; end if;
end $$;

-- Would this bet, with the player's other open ones, be a sure thing? Raises when it would.
create or replace function public.casino_mkt_fits(p_uid uuid, m public.casino_mkt_markets, p_side int, p_stake bigint, p_pays bigint)
returns void language plpgsql stable security definer set search_path = public as $$
declare one_ boolean; cost bigint; worst bigint;
begin
  if exists (select 1 from public.casino_mkt_tickets where user_id = p_uid and status = 'open' and market_id = m.id and side <> p_side) then
    raise exception 'casino: You already have the other side of that one. Cash it out instead.' using errcode = 'P0001';
  end if;
  select e.one into one_ from public.casino_mkt_events e where e.id = m.event_id;
  if not one_ then
    if exists (select 1 from public.casino_mkt_tickets where user_id = p_uid and status = 'open' and event_id = m.event_id and market_id <> m.id) then
      raise exception 'casino: One pick at a time on this one. Cash the other ticket out first.' using errcode = 'P0001';
    end if;
    return;
  end if;
  if not exists (select 1 from public.casino_mkt_tickets where user_id = p_uid and status = 'open' and event_id = m.event_id and market_id <> m.id) then return; end if;
  -- the least all of them pay, over every outcome that could win. "Somebody else" can win too, unless every outcome we
  -- know of is backed and those are the whole field (their prices add up to about 100, or one has no fresh price to tell).
  with mine as (select k.market_id, k.side, k.stake, k.pays from public.casino_mkt_tickets k where k.user_id = p_uid and k.status = 'open' and k.event_id = m.event_id
                union all select m.id, p_side, p_stake, p_pays),
       wins as (select x.id from public.casino_mkt_markets x where x.event_id = m.event_id and x.result is distinct from 0   -- who can still win
                union all select null where exists (select 1 from public.casino_mkt_markets y where y.event_id = m.event_id and y.result is distinct from 0 and not exists (select 1 from mine where mine.market_id = y.id and mine.side = 0))
                   or (select sum(coalesce(z.ask, 1)) from public.casino_mkt_markets y left join public.casino_mkt_prices z on z.market_id = y.id
                          and z.at > clock_timestamp() - make_interval(secs => (select quote_fresh from public.casino_mkt_cfg where id)) where y.event_id = m.event_id and y.result is distinct from 0) < 0.85)
  select (select sum(stake) from mine), min((select coalesce(sum(mine.pays), 0) from mine where (mine.market_id is not distinct from wins.id) = (mine.side = 0))) into cost, worst from wins;
  if worst >= cost then raise exception 'casino: With your other tickets here you''d win whatever happens. Pick another one.' using errcode = 'P0001'; end if;
end $$;

-- Where one outcome wins, do the prices still add up? Betting against all of them has to cost more than it can pay.
create or replace function public.casino_mkt_adds_up(p_event text, t timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select not e.one or coalesce((select sum(greatest(0, p.bid - c.margin)) from public.casino_mkt_markets m join public.casino_mkt_prices p on p.market_id = m.id
           where m.event_id = e.id and p.at > t - make_interval(secs => c.quote_fresh)), 0) <= 1
    from public.casino_mkt_events e, public.casino_mkt_cfg c where e.id = p_event and c.id;
$$;

-- A bet that waited too long (the reader stopped, or the chance passed): over, and its stake goes back.
-- The wallet is locked by the caller.
create or replace function public.casino_mkt_back(p_ask public.casino_mkt_asks, p_outcome text, p_why text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.casino_mkt_asks set decided_at = clock_timestamp(), outcome = p_outcome, why = p_why where id = p_ask.id and decided_at is null;
  if found and p_ask.kind = 'buy' then
    perform public.casino_apply(p_ask.user_id, 'sportsbook', p_ask.stake, jsonb_build_object('ticket', 'm' || p_ask.ticket_no, 'stake', p_ask.stake, 'refund', true, 'not_placed', true, 'board', true));
  end if;
end $$;
create or replace function public.casino_mkt_late(p_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a public.casino_mkt_asks;
begin
  if not exists (select 1 from public.casino_mkt_asks where user_id = p_uid and decided_at is null and asked_at < clock_timestamp() - interval '45 seconds') then return; end if;
  perform 1 from public.casino_wallets where user_id = p_uid for update;
  for a in select * from public.casino_mkt_asks where user_id = p_uid and decided_at is null and asked_at < clock_timestamp() - interval '45 seconds' for update loop
    perform public.casino_mkt_back(a, 'late');
  end loop;
end $$;

-- Ask for a bet at the price on the page. The stake leaves the wallet now and comes back if the bet doesn't go in.
--   {ok: true, ask}                                waiting (or, for a key already used, what became of it)
--   {ok: false, reason: 'changed', shut, price}    not at that price any more
create or replace function public.casino_mkt_bet(p_market text, p_side int, p_price int, p_stake bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u uuid := public.casino_require_loser(); c public.casino_mkt_cfg; t timestamptz; bal bigint; q record; why_ text;
  m public.casino_mkt_markets; p public.casino_mkt_prices; a public.casino_mkt_asks; pays_ bigint; tid bigint;
begin
  if p_key is null or p_market is null or p_side is null or p_side not in (0, 1) or p_price is null or abs(p_price) not between 100 and 99999 or p_stake is null or p_stake < 1 then
    raise exception 'casino: that bet is missing something' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = u for update;   -- one at a time per player
  t := clock_timestamp();
  perform public.casino_mkt_late(u);
  select * into a from public.casino_mkt_asks where user_id = u and key = p_key;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_mkt_ask_view(a)); end if;
  if exists (select 1 from public.casino_mkt_asks where user_id = u and decided_at is null) then
    raise exception 'casino: One at a time. The last one is still going in.' using errcode = 'P0001';
  end if;
  select * into c from public.casino_mkt_cfg where id;
  select * into m from public.casino_mkt_markets where id = p_market;
  if m.id is null then raise exception 'casino: no such bet' using errcode = 'P0001'; end if;
  select * into p from public.casino_mkt_prices where market_id = p_market;
  why_ := public.casino_mkt_shut(m, p, t, c.quote_fresh);
  select * into q from public.casino_mkt_quote(p, p_side);
  if why_ is not null or q.price is null then return jsonb_build_object('ok', false, 'reason', 'changed', 'shut', coalesce(why_, 'price')); end if;
  if abs(public.casino_sports_chance(p_price) - q.chance) > c.slack then return jsonb_build_object('ok', false, 'reason', 'changed', 'price', q.price); end if;
  if not public.casino_mkt_adds_up(m.event_id, t) then return jsonb_build_object('ok', false, 'reason', 'changed', 'shut', 'moving'); end if;
  pays_ := public.casino_sports_payout(p_stake, array[p_price]);
  perform public.casino_mkt_limits(u, m.event_id, p_stake, pays_);
  perform public.casino_mkt_fits(u, m, p_side, p_stake, pays_);
  select balance into bal from public.casino_wallets where user_id = u;
  if coalesce(bal, 0) < p_stake then raise exception 'casino: You don''t have that many Picky Bucks.' using errcode = 'P0001'; end if;
  -- the ordinary bet rules: whole chips, the room's minimum and maximum, covered by the balance
  tid := nextval('public.casino_mkt_tickets_id_seq');
  perform public.casino_take_bet(u, 'sportsbook', p_stake, jsonb_build_object('ticket', 'm' || tid, 'legs', 1, 'board', true));
  insert into public.casino_mkt_asks (user_id, key, kind, market_id, side, price, stake, ticket_no, asked_at) values (u, p_key, 'buy', p_market, p_side, p_price, p_stake, tid, t) returning * into a;
  return jsonb_build_object('ok', true, 'ask', public.casino_mkt_ask_view(a));
end $$;

-- Ask to cash a ticket out for the amount on the page. Same wait, same check.
create or replace function public.casino_mkt_sell(p_ticket bigint, p_value bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u uuid := public.casino_require_loser(); c public.casino_mkt_cfg; t timestamptz; k public.casino_mkt_tickets; v bigint; why_ text;
  m public.casino_mkt_markets; p public.casino_mkt_prices; a public.casino_mkt_asks;
begin
  if p_key is null or p_ticket is null or p_value is null or p_value < 1 then raise exception 'casino: that cash-out is missing something' using errcode = 'P0001'; end if;
  perform 1 from public.casino_wallets where user_id = u for update;
  t := clock_timestamp();
  perform public.casino_mkt_late(u);
  select * into a from public.casino_mkt_asks where user_id = u and key = p_key;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_mkt_ask_view(a)); end if;
  if exists (select 1 from public.casino_mkt_asks where user_id = u and decided_at is null) then
    raise exception 'casino: One at a time. The last one is still going in.' using errcode = 'P0001';
  end if;
  select * into k from public.casino_mkt_tickets where id = p_ticket and user_id = u and status = 'open';
  if k.id is null then raise exception 'casino: that ticket isn''t open' using errcode = 'P0001'; end if;
  select * into c from public.casino_mkt_cfg where id;
  select * into m from public.casino_mkt_markets where id = k.market_id;
  select * into p from public.casino_mkt_prices where market_id = k.market_id;
  why_ := public.casino_mkt_shut(m, p, t, c.quote_fresh, true);
  v := public.casino_mkt_cash(k, p);
  if why_ is not null or v is null then return jsonb_build_object('ok', false, 'reason', 'changed', 'shut', coalesce(why_, 'price')); end if;
  if abs(v - p_value) > c.slack * k.pays then return jsonb_build_object('ok', false, 'reason', 'changed', 'value', v); end if;
  insert into public.casino_mkt_asks (user_id, key, kind, market_id, side, value, ticket_no, ticket_id, asked_at) values (u, p_key, 'sell', k.market_id, k.side, p_value, k.id, k.id, t) returning * into a;
  return jsonb_build_object('ok', true, 'ask', public.casino_mkt_ask_view(a));
end $$;

-- Decide the asks whose wait is over, on a read made after it. Only casino_mkt_push calls it, under its lock.
create or replace function public.casino_mkt_decide()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record; c public.casino_mkt_cfg; a public.casino_mkt_asks; m public.casino_mkt_markets; p public.casino_mkt_prices; k public.casino_mkt_tickets; e public.casino_mkt_events;
  q record; t timestamptz; res text; msg text; tid bigint; v bigint; n int := 0;
begin
  select * into c from public.casino_mkt_cfg where id;
  for r in select id, user_id from public.casino_mkt_asks where decided_at is null and asked_at <= clock_timestamp() - make_interval(secs => c.delay) order by id loop
    res := null; msg := null; tid := null; k := null; a := null;
    begin
      perform 1 from public.casino_wallets where user_id = r.user_id for update;
      select * into a from public.casino_mkt_asks where id = r.id and decided_at is null for update;
      continue when a.id is null;
      tid := a.ticket_id; t := clock_timestamp();
      select * into m from public.casino_mkt_markets where id = a.market_id;
      select * into p from public.casino_mkt_prices where market_id = a.market_id;
      if a.asked_at < t - interval '45 seconds' then res := 'late';
      elsif a.kind = 'sell' and not exists (select 1 from public.casino_mkt_tickets where id = a.ticket_id and status = 'open') then res := 'closed';   -- it was paid meanwhile
      elsif p.at is null or p.at < a.asked_at + make_interval(secs => c.delay) then continue;   -- the next read decides
      else
        msg := public.casino_mkt_shut(m, p, t, c.fresh, a.kind = 'sell');
        if msg is null and a.kind = 'buy' and not public.casino_mkt_adds_up(m.event_id, t) then msg := 'moving'; end if;
        if msg is not null then res := case when msg = 'moving' then 'moved' else 'closed' end;
        elsif a.kind = 'buy' then
          select * into q from public.casino_mkt_quote(p, a.side);
          if q.price is null then res := 'closed';
          elsif abs(public.casino_sports_chance(a.price) - q.chance) > c.slack then res := 'moved';
          else
            select * into e from public.casino_mkt_events where id = m.event_id;
            tid := a.ticket_no;    -- its stake left the wallet when it was asked for
            insert into public.casino_mkt_tickets (id, user_id, key, event_id, market_id, side, price, mid, stake, pays, worth, placed_at, title, question, label, side_name, rule, ends, cond, token)
            values (tid, a.user_id, a.key, m.event_id, m.id, a.side, a.price, q.mid, a.stake, public.casino_sports_payout(a.stake, array[a.price]), a.stake, t, e.title, m.question, m.label, case a.side when 0 then m.side0 else m.side1 end, m.rule, m.ends, m.cond, m.token);
            res := 'done';
          end if;
        else
          select * into k from public.casino_mkt_tickets where id = a.ticket_id and user_id = a.user_id and status = 'open' for update;
          v := public.casino_mkt_cash(k, p);
          if k.id is null or v is null then res := 'closed';
          elsif abs(v - a.value) > c.slack * k.pays then res := 'moved';
          else
            update public.casino_mkt_tickets set status = 'sold', payout = a.value, settled_at = t where id = k.id;
            perform public.casino_apply(a.user_id, 'sportsbook', a.value, jsonb_build_object('ticket', 'm' || k.id, 'stake', k.stake, 'sold', true, 'board', true));
            res := 'done';
          end if;
        end if;
      end if;
    exception when others then
      res := 'refused'; msg := left(regexp_replace(sqlerrm, '^casino: ', ''), 200);   -- its own work rolled back
    end;
    if res = 'done' then update public.casino_mkt_asks set decided_at = clock_timestamp(), outcome = res, ticket_id = tid where id = r.id;
    elsif a.id is not null then
      perform 1 from public.casino_wallets where user_id = a.user_id for update;
      perform public.casino_mkt_back(a, res, msg);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- settling

create or replace function public.casino_mkt_settle(p_now timestamptz default clock_timestamp())
returns int language plpgsql security definer set search_path = public as $$
declare r record; k public.casino_mkt_tickets; won numeric; back bigint; n int := 0;
begin
  for r in
    select k2.id, m.result, m.result_ok_at is not null and m.cond = k2.cond and m.token = k2.token as final,
           case when m.gone_at is not null then 'It was pulled from the market.' else 'It never got a result.' end as why
      from public.casino_mkt_tickets k2 join public.casino_mkt_markets m on m.id = k2.market_id cross join public.casino_mkt_cfg c
     where c.id and k2.status = 'open' and (
           (m.result_ok_at is not null and m.cond = k2.cond and m.token = k2.token)
        -- no such question for a week, or no result two months late. Only while our own reads work.
        or ((m.gone_at <= p_now - make_interval(days => c.gone_days) or (m.result_since is null and greatest(m.ends, k2.ends) <= p_now - make_interval(days => c.late_days)))
            and exists (select 1 from public.casino_mkt_beat b where b.part = 'results' and b.at > p_now - interval '1 hour')))
     order by k2.id
  loop
    begin
      perform 1 from public.casino_wallets w join public.casino_mkt_tickets x on x.user_id = w.user_id where x.id = r.id for update of w;   -- the wallet first, like every bet
      select * into k from public.casino_mkt_tickets where id = r.id and status = 'open' for update;
      continue when k.id is null;
      won := case when r.final then case k.side when 0 then r.result else 1 - r.result end end;
      if won = 0 then
        update public.casino_mkt_tickets set status = 'lost', settled_at = p_now where id = k.id;
      elsif won = 1 then
        update public.casino_mkt_tickets set status = 'won', payout = k.pays, settled_at = p_now where id = k.id;
        perform public.casino_apply(k.user_id, 'sportsbook', k.pays, jsonb_build_object('ticket', 'm' || k.id, 'stake', k.stake, 'board', true));
      else
        back := case when r.final then least(k.stake, floor(k.pays * won))::bigint else k.stake end;
        update public.casino_mkt_tickets set status = 'refunded', payout = back, settled_at = p_now, why = case when r.final then 'It ended split, so it pays that share.' else r.why end where id = k.id;
        perform public.casino_apply(k.user_id, 'sportsbook', back, jsonb_build_object('ticket', 'm' || k.id, 'stake', k.stake, 'refund', true, 'board', true));
      end if;
      n := n + 1;
    exception when others then
      raise warning 'casino_mkt_settle ticket %: %', r.id, sqlerrm;    -- the rest still settle; health reports this one
    end;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- the feed

-- Everything the program hands over, all parts optional:
--   catalog: [{id, event, title, cat, rank, cond, token, question, label, side0, side1, rule, ends, starts, order, one}]
--   prices:  [{id, age (ms), bid, ask, listed, shut}]
--   results: [{id, cond, token, state: open|proposed|disputed|final|missing, value, ends}]
--   done:    {catalog: "note"} | {results: "note"}: that whole part went through
-- Answers what to read next.
create or replace function public.casino_mkt_push(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    -- bets waiting: read these books again, `wait` ms from now
    'asks', coalesce((select jsonb_agg(jsonb_build_object('id', m2.id, 'token', m2.token, 'wait', greatest(0, round(1000 * (extract(epoch from q.asked_at - now_) + c.delay))))) from public.casino_mkt_asks q
               join public.casino_mkt_markets m2 on m2.id = q.market_id where q.decided_at is null and q.asked_at > now_ - interval '45 seconds'), '[]'::jsonb),
    'hot', coalesce((select jsonb_agg(z.j) from (select jsonb_build_object('id', m3.id, 'token', m3.token) as j from public.casino_mkt_hot h
               join public.casino_mkt_markets m3 on (h.key = 'e:' || m3.event_id or h.key = 'm:' || m3.id) join public.casino_mkt_prices q3 on q3.market_id = m3.id
              where h.until > now_ and q3.at > now_ - interval '1 day' order by h.until desc, q3.at limit 150) z), '[]'::jsonb),
    'held', case when p->>'want' = 'held' then coalesce((select jsonb_agg(jsonb_build_object('id', m4.id, 'cond', m4.cond, 'token', m4.token)) from public.casino_mkt_markets m4
               where m4.result_ok_at is null and exists (select 1 from public.casino_mkt_tickets k4 where k4.market_id = m4.id and k4.status = 'open')), '[]'::jsonb) end);
end $$;

-- For the Mac's watchdog (service role): what's left for a person after a restart didn't help.
create or replace function public.casino_mkt_health(p_now timestamptz default clock_timestamp())
returns jsonb language sql stable security definer set search_path = public as $$
  with s as (
    select c.enabled, (select count(*) from public.casino_mkt_tickets where status = 'open') as open,
      (select round(extract(epoch from p_now - at) / 60, 1) from public.casino_mkt_beat where part = 'feed') as feed,
      (select round(extract(epoch from p_now - at) / 60, 1) from public.casino_mkt_beat where part = 'catalog') as catalog,
      (select round(extract(epoch from p_now - at) / 60, 1) from public.casino_mkt_beat where part = 'results') as results,
      (select count(*) from public.casino_mkt_live(p_now)) as listed, (select count(distinct event_id) from public.casino_mkt_live(p_now)) as events,
      (select count(*) from public.casino_mkt_tickets k join public.casino_mkt_markets m on m.id = k.market_id where k.status = 'open' and m.result_ok_at < p_now - interval '10 minutes') as unpaid,
      (select count(*) from public.casino_mkt_markets m where m.corrected is not null and (m.corrected->>'at')::timestamptz > p_now - interval '7 days') as corrected
    from public.casino_mkt_cfg c where c.id)
  select jsonb_build_object('enabled', enabled, 'open', open, 'feed_minutes', feed, 'catalog_minutes', catalog, 'results_minutes', results, 'listed', listed, 'events', events,
    'note', (select note from public.casino_mkt_beat where part = 'feed'),
    'problems', to_jsonb(array_remove(array[
      case when (enabled or open > 0) and coalesce(feed, 9999) > 5 then 'the board''s reader has said nothing for ' || coalesce(feed::text, '?') || ' minutes' end,
      case when enabled and coalesce(catalog, 9999) > 90 then 'no full read of the questions for ' || coalesce(catalog::text, '?') || ' minutes' end,
      case when open > 0 and coalesce(results, 9999) > 60 then 'no results read for ' || coalesce(results::text, '?') || ' minutes' end,
      case when enabled and listed < 100 then 'only ' || listed || ' questions have a price' end,
      case when unpaid > 0 then unpaid || ' decided tickets not paid' end,
      case when corrected > 0 then corrected || ' results changed after paying' end], null))) from s;
$$;

-- ---------------------------------------------------------------- the rest of the casino counts open tickets

-- Both copied from 20261224160000. Money riding: a board ticket counts for what it is still worth, a bet that waits for its stake.
create or replace function public.casino_riding(p_uid uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select sum(riding) from public.casino_seats where user_id = p_uid and left_at is null), 0)
       + coalesce((select sum(bet) from public.casino_rounds where user_id = p_uid and status = 'open'), 0)
       + coalesce((select sum(stake) from public.casino_sports_tickets where user_id = p_uid and status = 'open'), 0)
       + coalesce((select sum(stake) from public.casino_sports_asks where user_id = p_uid and decided_at is null and hold is not null), 0)
       + coalesce((select sum(worth) from public.casino_mkt_tickets where user_id = p_uid and status = 'open'), 0)
       + coalesce((select sum(stake) from public.casino_mkt_asks where user_id = p_uid and kind = 'buy' and decided_at is null), 0);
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
  sports as (
    select coalesce((select sum(k.stake) from public.casino_sports_tickets k where k.status = 'open'), 0)
         + coalesce((select sum(q.stake) from public.casino_sports_asks q where q.decided_at is null and q.hold is not null), 0)
         + coalesce((select sum(m.stake) from public.casino_mkt_tickets m where m.status = 'open'), 0)
         + coalesce((select sum(a.stake) from public.casino_mkt_asks a where a.kind = 'buy' and a.decided_at is null), 0) as chips),
  out as (
    select coalesce((select sum(s.riding) from public.casino_seats s where s.left_at is null), 0)
         + coalesce((select sum(r.bet) from public.casino_rounds r where r.status = 'open'), 0)
         + (select chips from sports) as chips)
  select jsonb_build_object(
    'net', coalesce((select sum(net) from g), 0) - (select chips from out),
    'by_game', coalesce((select jsonb_object_agg(game, net - case when game = 'sportsbook' then (select chips from sports) else 0 end) from g), '{}'::jsonb));
$$;

-- A lost ticket moves no money, so the wallet trigger never hears about it: VIP and the Lord look again here.
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_vip_mkt_ticket') then
    create constraint trigger casino_vip_mkt_ticket after insert or update of status on public.casino_mkt_tickets
      deferrable initially deferred for each row execute function public.casino_vip_trg();
  end if;
end $$;

-- ---------------------------------------------------------------- who may call what
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'casino\_mkt\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.name in ('casino_mkt_board', 'casino_mkt_find', 'casino_mkt_event', 'casino_mkt_state', 'casino_mkt_bet', 'casino_mkt_sell') then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.name in ('casino_mkt_push', 'casino_mkt_health') then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end $$;
revoke execute on function public.casino_riding(uuid) from public, anon, authenticated;
revoke execute on function public.casino_house() from public, anon, authenticated;
grant execute on function public.casino_house() to service_role;
