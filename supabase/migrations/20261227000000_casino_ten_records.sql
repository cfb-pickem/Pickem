-- Picky's Ten and the House Records (Charlie, 2026-12-26: make it more fun to come back to, like a real casino). docs/casino.md,
-- "Picky's Ten" and "House Records". Additive only. Both start switched off: tools/casino/fun.sh on ten | records.
--
-- PICKY'S TEN: one blackjack contest a day. Everybody starts with the same 1,000 points and is dealt the same ten hands, so a
-- balance of 0 plays a balance of 3 million even. Points are not Picky Bucks, never touch a wallet and win nothing but the title:
-- the cards are the same for everybody, so a prize could be farmed with a second login that looks first.
-- HOUSE RECORDS: who holds what, this week and ever. No chips, no odds: names on a wall.

create table if not exists public.casino_fun_cfg (part text primary key check (part in ('ten', 'records')), enabled boolean not null default false);
insert into public.casino_fun_cfg (part) values ('ten'), ('records') on conflict (part) do nothing;
create table if not exists public.casino_ten_days (
  day        date primary key,                 -- a Ten runs 5 AM to 5 AM Chicago, so a late night is one night
  shoes      jsonb not null,                   -- ten hands: {"p": player's pile, "d": dealer's pile}. Never leaves the server.
  created_at timestamptz not null default now());
create table if not exists public.casino_ten_runs (
  day         date not null references public.casino_ten_days(day),
  user_id     uuid not null references auth.users(id) on delete cascade,
  stack       bigint not null check (stack >= 0),
  hand_no     int not null default 0,          -- the hand being played, or the last one played
  live        jsonb,                           -- the hand in play; null between hands
  log         jsonb not null default '[]',     -- one entry per finished hand
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  primary key (day, user_id));
create table if not exists public.casino_records (
  period  text not null,                       -- 'all', or the Monday the week began (2026-12-21)
  key     text not null check (key in ('bj_streak', 'bj_cards', 'slot_x', 'big_win')),
  user_id uuid not null references auth.users(id) on delete cascade,
  value   numeric not null,
  detail  jsonb,
  at      timestamptz not null default now(),
  primary key (period, key));
create table if not exists public.casino_streaks (user_id uuid primary key references auth.users(id) on delete cascade, bj int not null default 0, at timestamptz not null default now());
do $$ declare t text; begin
  foreach t in array array['casino_fun_cfg', 'casino_ten_days', 'casino_ten_runs', 'casino_records', 'casino_streaks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

create or replace function public.casino_fun_on(p_part text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from casino_fun_cfg where part = p_part), false)
$$;

-- ---------------------------------------------------------------- Picky's Ten
-- The house rules of the contest, in one place. STABLE, not IMMUTABLE (see casino_giveaway_cfg).
create or replace function public.casino_ten_cfg() returns jsonb language sql stable as $$
  select '{"hands": 10, "stack": 1000, "min": 50, "max": 500}'::jsonb
$$;
create or replace function public.casino_ten_day() returns date language sql stable as $$
  select ((now() at time zone 'America/Chicago') - interval '5 hours')::date
$$;

-- Today's ten hands. The player's cards and the dealer's come off separate piles of one six-deck shuffle: what I do never changes
-- what the dealer gets, so two players' results differ only by how they played. The odds are an ordinary shoe's.
create or replace function public.casino_ten_shoes(p_day date) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s jsonb; a int[]; i int;
begin
  select shoes into s from casino_ten_days where day = p_day;
  if s is not null then return s; end if;
  s := '[]';
  for i in 1 .. (casino_ten_cfg()->>'hands')::int loop
    a := casino_shuffle(312);
    s := s || jsonb_build_array(jsonb_build_object('p', (select jsonb_agg(c % 52 order by n) from unnest(a[1:120]) with ordinality q(c, n)),
                                                   'd', (select jsonb_agg(c % 52 order by n) from unnest(a[121:160]) with ordinality q(c, n))));
  end loop;
  insert into casino_ten_days (day, shoes) values (p_day, s) on conflict (day) do nothing;
  select shoes into s from casino_ten_days where day = p_day;   -- two first players at once: the first one's cards
  return s;
end $$;

-- What the hand in play may do now: the blackjack table's rules, without insurance and surrender.
create or replace function public.casino_ten_can(p_live jsonb, p_stack bigint) returns jsonb language plpgsql stable set search_path = public as $$
declare a int := public.casino_bj_seat_active(p_live); h jsonb;
begin
  if a is null then return '{}'; end if;
  h := p_live->'hands'->a;
  return jsonb_build_object('hit', true, 'stand', true,
    'double', jsonb_array_length(h->'cards') = 2 and not coalesce((h->>'split_aces')::boolean, false) and p_stack >= (h->>'bet')::bigint,
    'split', public.casino_bj_can_split2(h, jsonb_array_length(p_live->'hands')) and p_stack >= (h->>'bet')::bigint);
end $$;

-- Everybody who finished a day, best first. Same points = same place.
create or replace function public.casino_ten_board(p_day date) returns table (user_id uuid, score bigint, place int, log jsonb, finished_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.user_id, r.stack, (rank() over (order by r.stack desc))::int, r.log, r.finished_at from casino_ten_runs r where r.day = p_day and r.finished_at is not null
$$;

create or replace function public.casino_ten_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb := casino_ten_cfg(); d date := casino_ten_day(); r casino_ten_runs; last date; out_ jsonb;
begin
  if not casino_fun_on('ten') then return '{"on": false}'; end if;
  select * into r from casino_ten_runs where day = d and user_id = p_uid;
  out_ := jsonb_build_object('on', true, 'day', d, 'rules', c,
    'ends_at', ((d + 1)::timestamp + interval '5 hours') at time zone 'America/Chicago',
    'finished', (select count(*) from casino_ten_runs where day = d and finished_at is not null));
  if r.user_id is not null then
    out_ := out_ || jsonb_build_object('me', jsonb_build_object('stack', r.stack, 'hand_no', r.hand_no, 'done', r.finished_at is not null, 'log', r.log,
      'live', case when r.live is not null then jsonb_build_object('dealer', jsonb_build_array(r.live->'dealer'->0), 'active', casino_bj_seat_active(r.live),
        'hands', (select jsonb_agg(casino_bj_hand_view(h) order by n) from jsonb_array_elements(r.live->'hands') with ordinality q(h, n)), 'can', casino_ten_can(r.live, r.stack)) end));
  end if;
  -- nobody sees the others' cards or scores before their own ten are played
  if r.finished_at is not null then
    out_ := out_ || jsonb_build_object('board', (select jsonb_agg(jsonb_build_object('name', casino_name(b.user_id), 'score', b.score, 'place', b.place, 'me', b.user_id = p_uid, 'log', b.log)
      order by b.place, b.finished_at) from casino_ten_board(d) b));
  end if;
  -- the last day somebody finished one
  select max(x.day) into last from casino_ten_runs x where x.day < d and x.day >= d - 7 and x.finished_at is not null;
  if last is not null then
    out_ := out_ || jsonb_build_object('last', jsonb_build_object('day', last, 'yesterday', last = d - 1, 'players', (select count(*) from casino_ten_board(last)),
      'score', (select max(b.score) from casino_ten_board(last) b),
      'winners', (select jsonb_agg(casino_name(b.user_id) order by b.finished_at) from casino_ten_board(last) b where b.place = 1),
      'my_place', (select b.place from casino_ten_board(last) b where b.user_id = p_uid)));
  end if;
  return out_;
end $$;

-- Dealer plays, every hand is paid in points, the next one is up. No live hand left = nothing to do.
create or replace function public.casino_ten_settle(p_run casino_ten_runs, p_shoe jsonb) returns casino_ten_runs language plpgsql volatile security definer set search_path = public as $$
declare r casino_ten_runs := p_run; c jsonb := casino_ten_cfg(); dealer int[] := casino_bj_ints(r.live->'dealer'); hands jsonb := r.live->'hands'; h jsonb; res jsonb;
        s17 boolean := (casino_bj_rules()->>'s17')::boolean; i int; k int := 2; staked bigint := 0; back bigint := 0; done jsonb := '[]';
begin
  if not casino_bj_natural(dealer) and exists (select 1 from jsonb_array_elements(hands) x where casino_bj_hand_live(x)) then
    while casino_bj_total(dealer) < 17 or (not s17 and casino_bj_total(dealer) = 17 and casino_bj_soft(dealer)) loop
      dealer := dealer || (p_shoe->'d'->>k)::int; k := k + 1;
    end loop;
  end if;
  for i in 0 .. jsonb_array_length(hands) - 1 loop
    h := hands->i; res := casino_bj_settle2(h, dealer);
    staked := staked + (h->>'bet')::bigint; back := back + (res->>'payout')::bigint;
    done := done || jsonb_build_array(jsonb_build_object('cards', h->'cards', 'bet', h->'bet', 'result', res->'result', 'total', casino_bj_total(casino_bj_ints(h->'cards')),
      'doubled', coalesce((h->>'doubled')::boolean, false)));
  end loop;
  r.stack := r.stack + back;
  r.log := r.log || jsonb_build_array(jsonb_build_object('bet', staked, 'net', back - staked, 'hands', done, 'dealer', to_jsonb(dealer), 'dealer_total', casino_bj_total(dealer), 'stack', r.stack));
  r.live := null;
  if r.hand_no >= (c->>'hands')::int or r.stack = 0 then r.finished_at := now(); end if;
  update casino_ten_runs set stack = r.stack, log = r.log, live = null, finished_at = r.finished_at where day = r.day and user_id = r.user_id;
  return r;
end $$;

create or replace function public.casino_ten_place(p_uid uuid, p_bet bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare c jsonb := casino_ten_cfg(); d date := casino_ten_day(); s jsonb; r casino_ten_runs; mn bigint; mx bigint;
begin
  if not casino_fun_on('ten') then raise exception 'casino: Picky''s Ten is off for now.' using errcode = 'P0001'; end if;
  s := casino_ten_shoes(d);
  insert into casino_ten_runs (day, user_id, stack) values (d, p_uid, (c->>'stack')::bigint) on conflict (day, user_id) do nothing;
  select * into r from casino_ten_runs where day = d and user_id = p_uid for update;
  if r.finished_at is not null then raise exception 'casino: You played today''s Ten. The next one is tomorrow.' using errcode = 'P0001'; end if;
  if r.live is not null then raise exception 'casino: Finish this hand first.' using errcode = 'P0001'; end if;
  mx := least((c->>'max')::bigint, r.stack); mn := least((c->>'min')::bigint, r.stack);
  if p_bet is null or p_bet < mn or p_bet > mx then raise exception 'casino: Bet % to % points.', mn, mx using errcode = 'P0001'; end if;
  s := s->r.hand_no;   -- 0-based: the next hand
  r.hand_no := r.hand_no + 1; r.stack := r.stack - p_bet;
  r.live := jsonb_build_object('pos', 2, 'dealer', jsonb_build_array(s->'d'->0, s->'d'->1),
    'hands', jsonb_build_array(jsonb_build_object('cards', jsonb_build_array(s->'p'->0, s->'p'->1), 'bet', p_bet, 'done', false)));
  update casino_ten_runs set stack = r.stack, hand_no = r.hand_no, live = r.live where day = d and user_id = p_uid;
  if casino_bj_natural(casino_bj_ints(r.live->'dealer')) or casino_bj_natural(casino_bj_ints(r.live->'hands'->0->'cards')) then perform casino_ten_settle(r, s); end if;
  return casino_ten_view(p_uid);
end $$;

create or replace function public.casino_ten_move(p_uid uuid, p_action text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare r casino_ten_runs; s jsonb; a int; h jsonb; h2 jsonb; hands jsonb; pos int; bet bigint; cards int[]; can jsonb; aces boolean;
begin
  if not casino_fun_on('ten') then raise exception 'casino: Picky''s Ten is off for now.' using errcode = 'P0001'; end if;
  select * into r from casino_ten_runs where day = casino_ten_day() and user_id = p_uid for update;
  if r.live is null then raise exception 'casino: No hand in play.' using errcode = 'P0001'; end if;
  can := casino_ten_can(r.live, r.stack);
  if p_action is null or not coalesce((can->>p_action)::boolean, false) then raise exception 'casino: You can''t do that now.' using errcode = 'P0001'; end if;
  s := casino_ten_shoes(r.day)->(r.hand_no - 1);
  a := casino_bj_seat_active(r.live); hands := r.live->'hands'; pos := (r.live->>'pos')::int;
  h := hands->a; cards := casino_bj_ints(h->'cards'); bet := (h->>'bet')::bigint;
  if p_action = 'hit' then
    cards := cards || (s->'p'->>pos)::int; pos := pos + 1;
    hands := jsonb_set(hands, array[a::text], h || jsonb_build_object('cards', to_jsonb(cards), 'done', casino_bj_total(cards) >= 21));
  elsif p_action = 'stand' then
    hands := jsonb_set(hands, array[a::text], h || '{"done": true}');
  elsif p_action = 'double' then
    r.stack := r.stack - bet; cards := cards || (s->'p'->>pos)::int; pos := pos + 1;
    hands := jsonb_set(hands, array[a::text], h || jsonb_build_object('cards', to_jsonb(cards), 'bet', bet * 2, 'doubled', true, 'done', true));
  else
    r.stack := r.stack - bet; aces := cards[1] % 13 = 0;
    h := h || jsonb_build_object('cards', jsonb_build_array(cards[1], (s->'p'->>pos)::int), 'split', true, 'split_aces', aces,
                                 'done', aces or casino_bj_total(array[cards[1], (s->'p'->>pos)::int]) >= 21);
    h2 := h || jsonb_build_object('cards', jsonb_build_array(cards[2], (s->'p'->>(pos + 1))::int), 'done', aces or casino_bj_total(array[cards[2], (s->'p'->>(pos + 1))::int]) >= 21);
    pos := pos + 2;
    hands := (select coalesce(jsonb_agg(x order by n), '[]') from jsonb_array_elements(hands) with ordinality q(x, n) where n - 1 < a) || jsonb_build_array(h, h2)
          || (select coalesce(jsonb_agg(x order by n), '[]') from jsonb_array_elements(hands) with ordinality q(x, n) where n - 1 > a);
  end if;
  r.live := r.live || jsonb_build_object('hands', hands, 'pos', pos);
  update casino_ten_runs set stack = r.stack, live = r.live where day = r.day and user_id = p_uid;
  if casino_bj_seat_active(r.live) is null then perform casino_ten_settle(r, s); end if;
  return casino_ten_view(p_uid);
end $$;

create or replace function public.casino_ten_bet(p_bet bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin return public.casino_ten_place(public.casino_require_loser(), p_bet); end $$;
create or replace function public.casino_ten_act(p_action text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin return public.casino_ten_move(public.casino_require_loser(), p_action); end $$;

-- ---------------------------------------------------------------- House Records
create or replace function public.casino_week(p_at timestamptz default now()) returns text language sql stable as $$
  select to_char(date_trunc('week', p_at at time zone 'America/Chicago'), 'YYYY-MM-DD')
$$;

-- What one settled round could set: rows of (key, value, detail). Bets of 100 and up, so nobody grinds a record a chip at a time.
-- Slots go by what the machine paid (summary.pay): a jackpot or a member's bonus isn't the reels.
create or replace function public.casino_record_marks(p_row casino_results, p_streak int) returns table (key text, value numeric, detail jsonb)
language sql stable set search_path = public as $$
  select 'bj_streak', p_streak, null::jsonb where p_row.game = 'blackjack' and p_row.payout > p_row.bet and p_streak >= 2
  union all
  select 'bj_cards', max(jsonb_array_length(h->'cards')), null from jsonb_array_elements(case when p_row.game = 'blackjack' and jsonb_typeof(p_row.summary->'hands') = 'array' then p_row.summary->'hands' else '[]' end) h
   where h->>'result' = 'win' having max(jsonb_array_length(h->'cards')) >= 5
  union all
  select 'slot_x', round((p_row.summary->>'pay')::numeric / p_row.bet, 1), jsonb_build_object('machine', p_row.kind, 'pay', p_row.summary->'pay')
   where p_row.game = 'slots' and (p_row.summary->>'pay')::numeric >= 5 * p_row.bet
  union all
  select 'big_win', p_row.payout - p_row.bet, jsonb_build_object('game', p_row.game) where p_row.payout - p_row.bet >= 1000
$$;

create or replace function public.casino_record_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare m record; per text; n int := 0;
begin
  begin
    if not casino_fun_on('records') or new.bet < 100 then return null; end if;
    if new.game = 'blackjack' then   -- a push keeps a run alive, it doesn't add to it
      insert into casino_streaks as s (user_id, bj) values (new.user_id, case when new.payout > new.bet then 1 else 0 end)
        on conflict (user_id) do update set at = now(), bj = case when new.payout > new.bet then s.bj + 1 when new.payout = new.bet then s.bj else 0 end returning bj into n;
    end if;
    for m in select * from casino_record_marks(new, n) loop
      foreach per in array array['all', casino_week(new.created_at)] loop
        continue when exists (select 1 from casino_records r where r.period = per and r.key = m.key and r.value >= m.value);
        continue when exists (select 1 from casino_human x where x.user_id = new.user_id and x.how = 'test');   -- a throwaway test player holds nothing
        exit when not pg_try_advisory_xact_lock(hashtext('casino_records'));   -- never wait here: a payout is behind us
        insert into casino_records as r (period, key, user_id, value, detail, at) values (per, m.key, new.user_id, m.value, m.detail, new.created_at)
          on conflict (period, key) do update set user_id = excluded.user_id, value = excluded.value, detail = excluded.detail, at = excluded.at where r.value < excluded.value;
      end loop;
    end loop;
  exception when others then raise warning 'casino_record_trg: %', sqlerrm;   -- a record can never break a payout
  end;
  return null;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_record' and tgrelid = 'public.casino_results'::regclass) then
    create trigger casino_record after insert on public.casino_results for each row execute function public.casino_record_trg();
  end if;
end $$;

-- The wall from everything played so far (fun.sh rebuild). Safe to run again: it only ever raises a mark.
create or replace function public.casino_records_rebuild() returns int language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('casino_records'));
  create temp table if not exists casino_rec_runs (id bigint primary key, user_id uuid, streak int) on commit drop;
  insert into casino_rec_runs
    select id, user_id, (count(*) filter (where payout > bet) over (partition by user_id, grp order by id))::int from (
      select r.id, r.user_id, r.payout, r.bet, count(*) filter (where r.payout < r.bet) over (partition by r.user_id order by r.id) as grp
        from casino_results r where r.game = 'blackjack' and r.bet >= 100) x on conflict (id) do nothing;
  insert into casino_streaks (user_id, bj) select distinct on (user_id) user_id, streak from casino_rec_runs order by user_id, id desc
    on conflict (user_id) do update set bj = excluded.bj;
  insert into casino_records as rec (period, key, user_id, value, detail, at)
    select distinct on (p.per, m.key) p.per, m.key, r.user_id, m.value, m.detail, r.created_at
      from casino_results r left join casino_rec_runs s on s.id = r.id
      cross join lateral casino_record_marks(r, coalesce(s.streak, 0)) m
      cross join lateral (values ('all'), (casino_week(r.created_at))) p(per)
     where r.bet >= 100 and exists (select 1 from casino_wallets w where w.user_id = r.user_id) and not exists (select 1 from casino_human x where x.user_id = r.user_id and x.how = 'test')
     order by p.per, m.key, m.value desc, r.id
    on conflict (period, key) do update set user_id = excluded.user_id, value = excluded.value, detail = excluded.detail, at = excluded.at where rec.value < excluded.value;
  get diagnostics n = row_count;
  return n;
end $$;

-- This week's marks and the all-time ones. The best Ten score comes from the runs themselves.
create or replace function public.casino_records_view(u uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare wk text := casino_week();
begin
  if not casino_fun_on('records') then return '{"on": false}'; end if;
  return jsonb_build_object('on', true, 'week', wk, 'streak', coalesce((select bj from casino_streaks where user_id = u), 0), 'marks', (
    select coalesce(jsonb_agg(jsonb_build_object('period', case when x.period = 'all' then 'all' else 'week' end, 'key', x.key, 'name', casino_name(x.user_id), 'me', x.user_id = u,
      'value', x.value, 'detail', x.detail, 'at', x.at)), '[]') from (
        select period, key, user_id, value, detail, at from casino_records where period in ('all', wk)
        union all
        (select 'all', 'ten', user_id, stack, null, finished_at from casino_ten_runs where finished_at is not null and day < casino_ten_day() and stack > 0 order by stack desc, finished_at limit 1)
        union all
        (select wk, 'ten', user_id, stack, null, finished_at from casino_ten_runs where finished_at is not null and day < casino_ten_day() and day >= wk::date and stack > 0 order by stack desc, finished_at limit 1)) x));
end $$;

-- What the lobby asks for: today's Ten and the wall, in one call.
create or replace function public.casino_wall() returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := public.casino_require_loser();
begin return jsonb_build_object('ten', casino_ten_view(u), 'records', casino_records_view(u)); end $$;

-- ---------------------------------------------------------------- the floor feed says what was won, not the stake that came back with it
-- As 20261225100000, plus 'net' for the games whose payout carries the stake (casino_feed_net knows it).
create or replace function public.casino_feed()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', public.casino_name(l.user_id), 'game', l.game,
                                        'delta', l.delta, 'at', l.created_at, 'net', l.net,
                                        'kind', case when l.game = 'promo' and l.note->>'kind' = 'nye' then 'nye' end)
                     order by l.id desc)
      from (select c.*, case when c.game in ('slots', 'roulette', 'craps', 'poker', 'blackjack', 'race') then public.casino_feed_net(c) end as net from public.casino_ledger c
             where c.game in ('welcome', 'broke')
                -- a big payout (stake included) that actually won something. Hold'em
                -- credits are cash-outs of a stack, not wins, so they stay off the
                -- feed; refunds (a changed race bet) and pushes are not wins either.
                or (c.delta >= 1000 and c.game <> 'holdem'
                    and c.game <> 'bug'
                    and not coalesce(c.note->>'refund' = 'true', false)
                    and public.casino_feed_net(c) > 0)
             order by c.id desc limit 15) l), '[]'::jsonb);
end $$;

-- Who may call what: the page's three, and nothing else (new functions start open on football's database and closed on the casino's).
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname ~ '^casino_(ten_.*|wall|records_.*|record_.*|fun_on|week)$') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_wall', 'casino_ten_bet', 'casino_ten_act') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
