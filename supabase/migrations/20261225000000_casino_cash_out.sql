-- Cash out (Charlie, 2026-12-23: "Make sure that there are always live cash out options"). docs/casino.md "Cash out".
--   * The Mac's sports-live program (tools/casino/sportslive/cash.mjs) reads, for exactly the lines people hold, what the
--     betting market would PAY for that side right now, and hands it to casino_cash_push().
--   * worth = stake x the odds of each leg x that chance; a won leg counts its exact odds, a push counts 1. The offer is
--     worth less a cut (2 cents on the dollar at even chances, less for long shots and sure things), rounded down.
--   * Cashing out works like a live bet: it waits live_delay seconds, and is paid only on prices read AFTER the wait, if the
--     offer hasn't dropped by more than slack x the cut. So what is paid is always less than the market itself would pay
--     at that moment, and knowing about a play first is worth nothing. Otherwise nothing happens and the bet stays on.
--   * Before a game the book's own price may be up to a minute behind the market. The first market read after a bet is kept
--     (casino_cash_start): if the bet was already worth more than its stake by then, that head start never comes back out.
--   * Playoff bets (casino_title): the chance everybody can see, less the same cut, only while that market is open.
--   * The ticket stays open while it waits. Paying flips it to 'cashed' in the same transaction as the one credit; every
--     other way to close a ticket only looks at open ones, and the ledger refuses a second credit for a ticket anyway.
--   * Off: update casino_cash_cfg set enabled = false (tools/casino/sportsbook.sh cash-off). Bets go on as before.
-- Additive: new tables and functions, and one more word in the ticket status. No shared function is replaced.

create table if not exists public.casino_cash_cfg (
  id         boolean primary key default true check (id),
  enabled    boolean not null default false,
  cut        numeric not null default 0.04,   -- x sqrt(p(1-p)): the house's part of a leg's chance, 2 cents at even chances
  slack      numeric not null default 0.75 check (slack >= 0 and slack < 1),   -- how much of the cut a price may drop during the wait
  fresh_live int not null default 15,         -- seconds a price lives while the game is on
  fresh_pre  int not null default 60          -- and before it
);
insert into public.casino_cash_cfg (id) values (true) on conflict (id) do nothing;

-- What the market pays for one side of one line, for lines on open tickets only.
create unlogged table if not exists public.casino_cash_prices (
  game_id    bigint not null,
  market     text not null,
  pick       text not null,
  line       numeric not null,         -- from the picked side, like the leg; 0 for a moneyline
  at         timestamptz not null,     -- when it was read
  win        numeric,                  -- the chance paid for that it wins
  safe       numeric,                  -- the same, for it winning or getting the stake back (whole-number lines)
  why        text,                     -- why there's no price at this moment
  home_score int, away_score int,
  primary key (game_id, market, pick, line)
);

-- A leg bought before its game: how many times its stake it was worth at the first read after the bet, at least 1.
create table if not exists public.casino_cash_start (
  ticket_id bigint not null references public.casino_sports_tickets(id) on delete cascade,
  game_id   bigint not null,
  edge      numeric not null check (edge >= 1),
  primary key (ticket_id, game_id)
);

create table if not exists public.casino_cash_asks (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        uuid not null,
  ticket_id  bigint not null references public.casino_sports_tickets(id) on delete cascade,
  amount     bigint not null check (amount > 0),   -- what the player was promised
  scores     jsonb,                                -- football scores when it was asked
  asked_at   timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  outcome    text check (outcome in ('paid', 'moved', 'paused', 'late', 'settled')),
  why        text,
  worth      numeric,                              -- what the ticket was worth when it was paid, for checking the edge
  unique (user_id, key)
);
create unique index if not exists casino_cash_asks_one on public.casino_cash_asks (ticket_id) where decided_at is null;
create index if not exists casino_cash_asks_user on public.casino_cash_asks (user_id, id desc);

do $$ declare t text; begin
  foreach t in array array['casino_cash_cfg', 'casino_cash_prices', 'casino_cash_start', 'casino_cash_asks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to service_role', t);
  end loop;
  -- one more way for a ticket to end
  alter table public.casino_sports_tickets drop constraint if exists casino_sports_tickets_status_check;
  alter table public.casino_sports_tickets add constraint casino_sports_tickets_status_check
    check (status in ('open', 'won', 'lost', 'refunded', 'cashed'));
end $$;
revoke all on sequence public.casino_cash_asks_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------- what a ticket is worth

-- One open ticket at one moment. offer: what we'd pay, null when there's no fair price, and then why (and where) says why.
-- worth: what the market would pay. read_at: the oldest price in it; null when none was needed.
create or replace function public.casino_cash_value(p_ticket bigint, t timestamptz)
returns table (offer bigint, worth numeric, why text, game text, read_at timestamptz, scores jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare c public.casino_cash_cfg; k public.casino_sports_tickets; f public.casino_future_bets; s record; d numeric; w numeric; b numeric; r2 numeric := 0; full_ numeric;
  yr int; x jsonb; o jsonb; p numeric; tol numeric; open_ int := 0;
begin
  scores := '{}';
  select * into c from public.casino_cash_cfg where id;
  select * into k from public.casino_sports_tickets where id = p_ticket;
  if not c.enabled or not (select enabled from public.casino_sports_cfg where id) then why := 'off'; return next; return; end if;
  if k.id is null or k.status <> 'open' then why := 'settled'; return next; return; end if;
  b := k.stake; full_ := k.stake;

  select * into f from public.casino_future_bets where ticket_id = k.id;
  if f.ticket_id is not null then
    if f.source <> 'title' then why := 'off'; return next; return; end if;
    yr := public.casino_title_season();
    if f.market is distinct from yr::text then why := 'decided'; return next; return; end if;
    x := public.casino_title_input(yr); o := public.casino_title_odds(x); why := public.casino_title_shut(yr, x, o);
    if why is not null then return next; return; end if;
    p := (o->'p'->>f.pick)::numeric;
    if p is null then why := 'updating'; return next; return; end if;
    worth := k.stake * public.casino_cash_odds(f.price) * p;
    offer := floor(worth * (1 - least(0.5, c.cut * sqrt((1 - p) / greatest(p, 0.0001)))));
    if offer < 1 then offer := null; why := 'nothing'; end if;
    return next; return;
  end if;

  for s in select l.*, g.status as g_status, g.league, g.start_at, g.result_since, g.home_id as g_home, g.away_id as g_away,
                  coalesce(g.away_abbr, g.away) || ' at ' || coalesce(g.home_abbr, g.home) as name,
                  q.at, q.win, q.safe, q.why as q_why, q.home_score as q_h, q.away_score as q_a, e.edge
             from public.casino_sports_legs l join public.casino_sports_games g on g.id = l.game_id
             left join public.casino_cash_prices q on q.game_id = l.game_id and q.market = l.market and q.pick = l.pick and q.line = coalesce(l.line, 0)
             left join public.casino_cash_start e on e.ticket_id = l.ticket_id and e.game_id = l.game_id
            where l.ticket_id = k.id order by l.kickoff, l.game_id loop
    d := public.casino_cash_odds(s.price);
    if s.result = 'lose' then why := 'lost'; game := s.name; return next; return; end if;
    if s.result = 'win' then b := b * d; full_ := full_ * d; continue; end if;
    if s.result is not null then continue; end if;                                -- a push or a called-off game: that leg is out
    open_ := open_ + 1; full_ := full_ * d;
    why := case when s.g_status in ('final', 'off') or s.result_since is not null then 'final'
                when s.g_home <> s.home_id or s.g_away <> s.away_id then 'updating'
                -- moved past the refund window (or stopped and put back on the schedule): the leg gives the stake back, the market plays on
                when s.g_status = 'pre' and (s.start_at + interval '5 hours' > s.kickoff + make_interval(hours => (select void_hours from public.casino_sports_cfg where id))
                                             or k.placed_at > s.kickoff or s.q_h is not null) then 'postponed'
                when s.at is null or s.at < t - make_interval(secs => case when s.g_status = 'in' or s.start_at <= t then c.fresh_live else c.fresh_pre end) then 'no fresh price'
                when s.q_why is not null then s.q_why
                when s.win is null or s.safe is null then 'no price'
                when s.edge is null and k.placed_at < s.kickoff and t < k.placed_at + interval '3 minutes' then 'no fresh price' end;   -- not looked at yet
    if why is not null then game := s.name; return next; return; end if;
    -- before a game the book may sell a side up to price_tol under the market's middle: never buy it back at that
    tol := case when s.g_status = 'pre' and s.start_at > t then (select price_tol from public.casino_sports_cfg where id) else 0 end;
    w := public.casino_cash_leg(d, s.win - tol, s.safe - tol) / coalesce(s.edge, 1);
    if w <= 0 then why := 'nothing'; game := s.name; return next; return; end if;
    b := b * w;
    r2 := r2 + c.cut * c.cut * greatest(0, d - w) / w;                            -- (cut x sqrt((1-p)/p)) squared, p = w/d
    read_at := least(coalesce(read_at, s.at), s.at);
    if s.league in ('nfl', 'cfb') then scores := scores || jsonb_build_object(s.game_id::text, s.q_h || '-' || s.q_a); end if;
  end loop;
  if open_ = 0 then why := 'final'; return next; return; end if;                  -- all graded: paying in a moment
  worth := b;
  offer := least(floor(b * (1 - least(0.5, sqrt(r2)))), floor(full_));
  if offer < 1 then offer := null; why := 'nothing'; end if;
  return next;
end $$;

-- +150 -> 2.5, -110 -> 210/110
create or replace function public.casino_cash_odds(p int)
returns numeric language sql immutable set search_path = public as $$
  select case when p > 0 then (100 + p) / 100.0 else (100 - p)::numeric / (-p) end;
$$;

-- What a leg at odds d is worth per chip: it wins, d; it pushes, the stake; it loses, nothing.
create or replace function public.casino_cash_leg(d numeric, win numeric, safe numeric)
returns numeric language sql immutable set search_path = public as $$
  select (d - 1) * greatest(0, least(win, safe)) + greatest(0, safe);
$$;

-- Close a ticket and pay it. The caller holds the wallet. False: somebody else closed it, or is closing it right now.
create or replace function public.casino_cash_pay(p_uid uuid, p_ticket bigint, p_amount bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare k public.casino_sports_tickets;
begin
  -- settling locks tickets first and wallets second: never wait for a ticket while holding the wallet
  select * into k from public.casino_sports_tickets where id = p_ticket and user_id = p_uid and status = 'open' for update skip locked;
  if k.id is null then return false; end if;
  update public.casino_sports_tickets set status = 'cashed', payout = p_amount, settled_at = clock_timestamp() where id = k.id;
  update public.casino_future_bets set result = 'void', why = 'Cashed out', graded_at = clock_timestamp() where ticket_id = k.id and result is null;
  perform public.casino_apply(p_uid, 'sportsbook', p_amount, jsonb_build_object('ticket', k.id, 'stake', k.stake, 'cash_out', true));
  return true;
end $$;

-- ---------------------------------------------------------------- asking, deciding

create or replace function public.casino_cash_ask_view(a public.casino_cash_asks)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when a.id is null then null else jsonb_build_object('key', a.key, 'ticket', a.ticket_id, 'amount', a.amount, 'why', a.why,
    'outcome', case when a.decided_at is null and a.asked_at < clock_timestamp() - interval '45 seconds' then 'late' else a.outcome end,   -- never paid after that
    'wait', greatest(0, ceil(extract(epoch from a.asked_at - clock_timestamp())) + (select live_delay from public.casino_sports_cfg where id))) end;
$$;

-- Cash out at the amount on the page.
--   {ok: true, ask}                       waiting, or (same key, or another phone was first) what's going on with it
--   {ok: true, ask: {outcome: 'paid'}}    a playoff bet: paid on the spot, its price is worked out here and now
--   {ok: false, offer, why}               not at that amount any more; nothing happened
create or replace function public.casino_cash_out(p_ticket bigint, p_amount bigint, p_key uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); t timestamptz; a public.casino_cash_asks; k public.casino_sports_tickets; v record;
  slack_ numeric; future_ boolean;
begin
  if p_ticket is null or p_amount is null or p_amount < 1 or p_key is null then
    raise exception 'casino: that cash out is missing something' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = u for update;     -- one at a time per player; everything below is read after it
  t := clock_timestamp();
  select * into a from public.casino_cash_asks where user_id = u and key = p_key;
  if a.id is not null then
    return jsonb_build_object('ok', true, 'ask', public.casino_cash_ask_view(a), 'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  select * into k from public.casino_sports_tickets where id = p_ticket and user_id = u;
  if k.id is null then raise exception 'casino: no such bet' using errcode = 'P0001'; end if;
  if k.status <> 'open' then return jsonb_build_object('ok', false, 'offer', null, 'why', 'settled'); end if;
  update public.casino_cash_asks set decided_at = t, outcome = 'late' where ticket_id = k.id and decided_at is null and asked_at < t - interval '45 seconds';
  select * into a from public.casino_cash_asks where ticket_id = k.id and decided_at is null;
  if a.id is not null then return jsonb_build_object('ok', true, 'ask', public.casino_cash_ask_view(a)); end if;

  select * into v from public.casino_cash_value(k.id, t);
  if v.offer is null then return jsonb_build_object('ok', false, 'offer', null, 'why', v.why, 'game', v.game); end if;
  future_ := exists (select 1 from public.casino_future_bets where ticket_id = k.id);
  slack_ := case when future_ then 0 else (select slack from public.casino_cash_cfg where id) end;
  if p_amount > v.offer + slack_ * (v.worth - v.offer) then return jsonb_build_object('ok', false, 'offer', v.offer, 'why', 'moved'); end if;
  -- it went up since the page last looked: the player gets the better one
  insert into public.casino_cash_asks (user_id, key, ticket_id, amount, scores, asked_at)
  values (u, p_key, k.id, greatest(p_amount, v.offer), v.scores, t) returning * into a;
  if future_ then
    if not public.casino_cash_pay(u, k.id, a.amount) then return jsonb_build_object('ok', false, 'offer', null, 'why', 'settled'); end if;
    update public.casino_cash_asks set decided_at = clock_timestamp(), outcome = 'paid', worth = v.worth where id = a.id returning * into a;
  end if;
  return jsonb_build_object('ok', true, 'ask', public.casino_cash_ask_view(a), 'balance', (select balance from public.casino_wallets where user_id = u));
end $$;

-- Decide the ones whose wait is over, on prices read after it. Runs with every push, never by a player.
create or replace function public.casino_cash_decide()
returns int language plpgsql security definer set search_path = public as $$
declare r record; a public.casino_cash_asks; v record; c public.casino_cash_cfg; delay_ interval; t timestamptz; res text; msg text; n int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('casino_cash')) then return 0; end if;
  select * into c from public.casino_cash_cfg where id;
  select make_interval(secs => live_delay) into delay_ from public.casino_sports_cfg where id;
  for r in select id, user_id from public.casino_cash_asks where decided_at is null and asked_at <= clock_timestamp() - delay_ order by id loop
    begin
      perform 1 from public.casino_wallets where user_id = r.user_id for update skip locked;
      continue when not found;                                            -- busy: the next push decides
      select * into a from public.casino_cash_asks where id = r.id and decided_at is null for update;
      continue when a.id is null;
      t := clock_timestamp(); res := null; msg := null;
      select * into v from public.casino_cash_value(a.ticket_id, t);
      if a.asked_at < t - interval '45 seconds' then res := 'late';
      elsif v.why in ('settled', 'lost') then res := 'settled';
      elsif v.why = 'no fresh price' or v.read_at < a.asked_at + delay_ then continue;   -- the next read decides
      elsif v.offer is null then res := case when v.why = 'final' then 'settled' else 'paused' end; msg := v.why;
      elsif v.scores is distinct from a.scores then res := 'moved'; msg := 'just scored';
      elsif a.amount > v.offer + c.slack * (v.worth - v.offer) then res := 'moved';
      elsif public.casino_cash_pay(a.user_id, a.ticket_id, a.amount) then res := 'paid';
      else continue;                                                      -- being settled at this moment: look again
      end if;
      update public.casino_cash_asks set decided_at = clock_timestamp(), outcome = res, why = msg, worth = v.worth where id = a.id;
      n := n + 1;
    exception when others then
      raise warning 'casino_cash_decide %: %', r.id, sqlerrm;            -- its work rolled back; the next push tries again, or it runs out
    end;
  end loop;
  return n;
end $$;

-- What my open tickets would pay right now, and what became of my last cash out. Asked every few seconds while My bets is open.
create or replace function public.casino_cash_state()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser(); t timestamptz := clock_timestamp(); a public.casino_cash_asks;
begin
  select * into a from public.casino_cash_asks where user_id = u and asked_at > t - interval '3 minutes' order by id desc limit 1;
  return jsonb_build_object('now', t, 'on', (select c.enabled and s.enabled from public.casino_cash_cfg c, public.casino_sports_cfg s where c.id and s.id),
    'tickets', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'offer', v.offer, 'why', v.why, 'game', v.game,
          'waiting', (select public.casino_cash_ask_view(q) from public.casino_cash_asks q where q.ticket_id = k.id and q.decided_at is null and q.asked_at > t - interval '45 seconds')) order by k.id desc)
        from public.casino_sports_tickets k cross join lateral public.casino_cash_value(k.id, t) v where k.user_id = u and k.status = 'open'), '[]'::jsonb),
    'ask', public.casino_cash_ask_view(a), 'balance', (select w.balance from public.casino_wallets w where w.user_id = u));
end $$;

-- ---------------------------------------------------------------- the Mac's side

-- p: {rows: [{g, m, p, l, age (ms), win, safe, why, home_id, home, away}]}; home and away are the scores as home_id's side sees them.
-- Answers with the lines on open tickets, so the next round reads exactly those, and whether somebody is waiting.
create or replace function public.casino_cash_push(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    'asks', (select count(*) from public.casino_cash_asks where decided_at is null and asked_at > t - interval '45 seconds'),
    'want', coalesce((select jsonb_agg(jsonb_build_object('g', x.game_id::text, 'm', x.market, 'p', x.pick, 'l', x.line, 'league', x.league, 'day', x.day,
        'start', x.start_at, 'home_id', x.home_id, 'away_id', x.away_id)) from (
      select distinct l.game_id, l.market, l.pick, l.line, gm.league, gm.day, gm.start_at, gm.home_id, gm.away_id
        from public.casino_sports_tickets k join public.casino_sports_legs l on l.ticket_id = k.id join public.casino_sports_games gm on gm.id = l.game_id
       where k.status = 'open' and l.result is null and gm.status in ('pre', 'in') and gm.result_since is null) x), '[]'));
end $$;

-- For the Mac's watchdog (service role).
create or replace function public.casino_cash_health(p_now timestamptz default clock_timestamp())
returns jsonb language sql stable security definer set search_path = public as $$
  with k as (select t.id, v.* from public.casino_sports_tickets t cross join lateral public.casino_cash_value(t.id, p_now) v where t.status = 'open')
  select jsonb_build_object('on', c.enabled,
    'beat_minutes', (select round(extract(epoch from p_now - b.at) / 60, 1) from public.casino_sports_beat b where b.part = 'cash'),
    'open', (select count(*) from k), 'priced', (select count(*) from k where offer is not null),
    'why', (select jsonb_object_agg(coalesce(why, 'priced'), n) from (select why, count(*) as n from k group by why) z),
    'paid_24h', (select count(*) from public.casino_cash_asks a where a.outcome = 'paid' and a.decided_at > p_now - interval '1 day'),
    -- must always be 0: paid more than the market would have, or a cashed ticket without exactly its one credit
    'wrong', (select count(*) from public.casino_cash_asks a where a.outcome = 'paid' and a.amount > a.worth)
           + (select count(*) from public.casino_sports_tickets t where t.status = 'cashed'
                and (select coalesce(sum(l.delta), 0) from public.casino_ledger l where l.game = 'sportsbook' and l.note->>'ticket' = t.id::text and l.delta > 0) <> t.payout))
    from public.casino_cash_cfg c where c.id;
$$;

-- ---------------------------------------------------------------- who may call what
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'casino\_cash\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function public.casino_cash_out(bigint, bigint, uuid) to authenticated;
grant execute on function public.casino_cash_state() to authenticated;
grant execute on function public.casino_cash_push(jsonb) to service_role;
grant execute on function public.casino_cash_health(timestamptz) to service_role;
