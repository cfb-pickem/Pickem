-- Grudge Match and Call a Game (Charlie, 2026-12-26: work out why the guys start, stop and come back, and build for that).
-- docs/casino.md, "Grudge Match" and "Call a Game". Additive only. Both start switched off: tools/casino/friends.sh on grudge | call.
--
-- GRUDGE MATCH: two players, ten rounds each, at any table and any stake, now or hours apart. A round is worth what it won or
-- lost in BETS, not chips (an even-money win +1, a loss -1, 35 to 1 +35), so a refill of 1,000 plays a balance of 5 million even
-- and betting bigger does nothing. It reads the rounds people play anyway: no odds, payout or balance changes. The prize is the
-- name on the board: chips would be farmed with a second login.
-- CALL A GAME: "hold'em at 9". Whoever is in says so. Inside the casino only: no texts, no posts.

create table if not exists public.casino_grudges (
  id         bigserial primary key,
  a          uuid not null references auth.users(id) on delete cascade,   -- who put it up (and played first or is playing)
  b          uuid references auth.users(id) on delete cascade,            -- null: whoever takes it
  game       text not null default 'any' check (game in ('any', 'blackjack', 'slots', 'roulette', 'race')),
  need       int not null check (need between 1 and 20),
  passed     uuid[] not null default '{}',                                -- said no thanks: they aren't shown it again
  created_at timestamptz not null default now(),
  ends_at    timestamptz not null,
  done_at    timestamptz,
  off_at     timestamptz,
  off_by     uuid);
create table if not exists public.casino_grudge_sides (
  grudge_id  bigint not null references public.casino_grudges(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  n          int not null default 0,
  pts        numeric not null default 0,
  log        jsonb not null default '[]',                                 -- one {"g": game, "p": points} a round
  started_at timestamptz not null default now(),
  ended_at   timestamptz,
  primary key (grudge_id, user_id));
create unique index if not exists casino_grudge_playing on public.casino_grudge_sides (user_id) where ended_at is null;   -- one at a time
create index if not exists casino_grudges_open on public.casino_grudges (ends_at) where done_at is null and off_at is null;

create table if not exists public.casino_calls (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  game       text not null check (game in ('blackjack', 'holdem', 'race')),
  at         timestamptz not null,
  created_at timestamptz not null default now(),
  off_at     timestamptz);
create index if not exists casino_calls_at on public.casino_calls (at) where off_at is null;
create table if not exists public.casino_call_ins (
  call_id bigint not null references public.casino_calls(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  in_at   timestamptz not null default now(),
  out_at  timestamptz,
  primary key (call_id, user_id));
do $$ declare t text; begin
  foreach t in array array['casino_grudges', 'casino_grudge_sides', 'casino_calls', 'casino_call_ins'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['casino_grudges_id_seq', 'casino_calls_id_seq'] loop execute format('revoke all on sequence public.%I from public, anon, authenticated', t); end loop;
end $$;

-- ---------------------------------------------------------------- who
-- Throwaway test players only ever meet each other: a real player never sees one.
create or replace function public.casino_is_test(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_human where user_id = p_uid and how = 'test')
$$;
create or replace function public.casino_team_of(p_uid uuid) returns bigint language sql stable security definer set search_path = public as $$
  select t.team_id from teams t where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1   -- as casino_name
$$;

-- ---------------------------------------------------------------- the points
-- What one settled round was worth, in bets, to one decimal. Null: it doesn't count (under 100, or a bet that can hardly lose).
-- Blackjack: the hand, its splits and doubles; side bets and insurance are their own thing. Slots and roulette: what the game paid,
-- without jackpots and anybody's room or Diamond bonus, so everybody's round is worth the same.
create or replace function public.casino_grudge_points(p_game text, p_bet bigint, p_payout bigint, p_sum jsonb, p_base bigint default null) returns numeric
language plpgsql immutable set search_path = public as $$
declare base numeric; h jsonb; x numeric := 0;
begin
  if p_bet is null or p_bet < 100 then return null; end if;
  if p_game = 'blackjack' then
    if jsonb_typeof(p_sum->'hands') is distinct from 'array' or jsonb_array_length(p_sum->'hands') = 0 then return null; end if;
    base := coalesce(p_base, (select min((q->>'bet')::numeric) from jsonb_array_elements(p_sum->'hands') q));
    if base < 100 then return null; end if;
    for h in select q from jsonb_array_elements(p_sum->'hands') q loop
      x := x + (h->>'bet')::numeric / base * case h->>'result' when 'win' then 1 when 'even_money' then 1 when 'blackjack' then 1.5 when 'push' then 0 when 'surrender' then -0.5 else -1 end;
    end loop;
    return round(x, 1);
  elsif p_game in ('slots', 'roulette') then
    if p_game = 'roulette' and coalesce((p_sum->>'cover')::int, 0) not between 1 and 24 then return null; end if;   -- red and black at once risks nothing
    return round(coalesce((p_sum->>'pay')::numeric, 0) / p_bet - 1, 1);
  elsif p_game = 'race' then
    if (select count(distinct n) from jsonb_array_elements(p_sum->'bets') b cross join lateral jsonb_array_elements_text(b->'horses') n) > 3 then return null; end if;
    return round(p_payout::numeric / p_bet - 1, 1);
  end if;
  return null;
end $$;

-- One round settled: if this player has a match on, it goes on their card. Only their own row is written, so nobody waits on
-- anybody; everybody else pays one look at a tiny index.
create or replace function public.casino_grudge_round(p_uid uuid, p_game text, p_bet bigint, p_payout bigint, p_sum jsonb) returns void
language plpgsql volatile security definer set search_path = public as $$
declare x numeric; base bigint;
begin
  if not exists (select 1 from casino_grudge_sides where user_id = p_uid and ended_at is null) then return; end if;
  if p_game = 'blackjack' then   -- the bet that opened the hand: a double counts double
    select (s.state->>'bet')::bigint into base from casino_seats s where s.user_id = p_uid and s.game = 'blackjack'
       and jsonb_array_length(coalesce(s.state->'hands', '[]')) = jsonb_array_length(coalesce(p_sum->'hands', '[]')) order by s.id desc limit 1;
  end if;
  x := casino_grudge_points(p_game, p_bet, p_payout, p_sum, base);
  if x is null then return; end if;
  update casino_grudge_sides s set n = s.n + 1, pts = s.pts + x, log = s.log || jsonb_build_array(jsonb_build_object('g', p_game, 'p', x)),
         ended_at = case when s.n + 1 >= g.need then now() end
    from casino_grudges g where s.user_id = p_uid and s.ended_at is null and g.id = s.grudge_id and g.off_at is null and g.ends_at > now() and g.game in ('any', p_game);
exception when others then raise warning 'casino_grudge_round: %', sqlerrm;   -- a match can never break a payout
end $$;
create or replace function public.casino_grudge_result_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin perform casino_grudge_round(new.user_id, new.game, new.bet, new.payout, new.summary); return null; end $$;
create or replace function public.casino_grudge_race_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin perform casino_grudge_round(new.user_id, 'race', new.bet, new.payout, new.state); return null; end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_grudge_result' and tgrelid = 'public.casino_results'::regclass) then
    create trigger casino_grudge_result after insert on public.casino_results for each row when (new.game in ('blackjack', 'slots', 'roulette')) execute function public.casino_grudge_result_trg();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'casino_grudge_race' and tgrelid = 'public.casino_rounds'::regclass) then
    create trigger casino_grudge_race after insert on public.casino_rounds for each row when (new.game = 'race' and new.status = 'done') execute function public.casino_grudge_race_trg();
  end if;
end $$;

-- ---------------------------------------------------------------- what a player sees
-- Both cards are in: it's a result. Out of time: it's nothing, for either of them.
create or replace function public.casino_grudge_sweep() returns void language sql volatile security definer set search_path = public as $$
  update casino_grudges g set done_at = now() where g.done_at is null and g.off_at is null
     and (select count(*) from casino_grudge_sides s where s.grudge_id = g.id and s.n >= g.need) = 2;
  update casino_grudge_sides s set ended_at = now() from casino_grudges g where s.ended_at is null and g.id = s.grudge_id and (g.off_at is not null or g.ends_at <= now());
$$;
-- The other card shows only as far as I've played mine: nobody chases a number the other one couldn't see, live or a day later.
create or replace function public.casino_grudge_row(g public.casino_grudges, p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid := case when g.a = p_uid then g.b else g.a end; m casino_grudge_sides; t casino_grudge_sides; seen int; tp numeric;
begin
  select * into m from casino_grudge_sides where grudge_id = g.id and user_id = p_uid;
  if o is not null then select * into t from casino_grudge_sides where grudge_id = g.id and user_id = o; end if;
  seen := least(coalesce(t.n, 0), coalesce(m.n, 0));
  select coalesce(sum((e->>'p')::numeric), 0) into tp from (select e from jsonb_array_elements(coalesce(t.log, '[]')) with ordinality q(e, k) where k <= seen) z;
  return jsonb_build_object('id', g.id, 'game', g.game, 'need', g.need, 'ends_at', g.ends_at, 'mine', g.a = p_uid,
    'opp', case when o is not null then casino_name(o) end, 'team', case when o is not null then casino_team_of(o) end,
    'me', case when m.user_id is not null then jsonb_build_object('n', m.n, 'pts', m.pts, 'log', m.log) end,
    'them', case when t.user_id is not null then jsonb_build_object('n', seen, 'pts', tp, 'log', (select coalesce(jsonb_agg(e order by k), '[]') from jsonb_array_elements(t.log) with ordinality q(e, k) where k <= seen),
      'done', t.n >= g.need) end,
    'state', case when g.off_at is not null then 'off' when g.done_at is not null then 'done' when m.user_id is null then 'open' when m.n < g.need then 'playing' else 'waiting' end,
    'off_by', case when g.off_by = p_uid then 'me' when g.off_by is not null then casino_name(g.off_by) end,
    'won', case when g.done_at is null then null when m.pts > t.pts then 'me' when m.pts < t.pts then 'them' else 'tie' end, 'at', coalesce(g.done_at, g.off_at));
end $$;
create or replace function public.casino_grudge_view(p_uid uuid) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare tst boolean := casino_is_test(p_uid);
begin
  if not casino_extra_on('grudge') then return '{"on": false}'; end if;
  if exists (select 1 from casino_grudges where done_at is null and off_at is null) then perform casino_grudge_sweep(); end if;
  return jsonb_build_object('on', true,
    'playing', (select casino_grudge_row(g, p_uid) from casino_grudges g join casino_grudge_sides s on s.grudge_id = g.id where s.user_id = p_uid and s.ended_at is null),
    -- theirs, for me to take: by name first
    'incoming', (select coalesce(jsonb_agg(casino_grudge_row(g, p_uid) || jsonb_build_object('named', g.b is not null) order by g.b is null, g.id), '[]') from (
      select g.* from casino_grudges g where g.done_at is null and g.off_at is null and g.ends_at > now() and g.a <> p_uid and (g.b = p_uid or (g.b is null and p_uid <> all (g.passed)))
         and not exists (select 1 from casino_grudge_sides s where s.grudge_id = g.id and s.user_id = p_uid) and casino_is_test(g.a) = tst order by g.b is null, g.id limit 6) g),
    'waiting', (select coalesce(jsonb_agg(casino_grudge_row(g, p_uid) order by g.id), '[]') from casino_grudges g join casino_grudge_sides s on s.grudge_id = g.id and s.user_id = p_uid
       where g.done_at is null and g.off_at is null and g.ends_at > now() and s.n >= g.need),
    'recent', (select coalesce(jsonb_agg(casino_grudge_row(g, p_uid) order by coalesce(g.done_at, g.off_at) desc), '[]') from (
      select g.* from casino_grudges g join casino_grudge_sides s on s.grudge_id = g.id and s.user_id = p_uid
       where (g.done_at > now() - interval '7 days' or (g.off_at > now() - interval '1 day' and g.b is not null)) order by coalesce(g.done_at, g.off_at) desc limit 4) g),
    -- everybody against everybody, ever
    'rivals', (select coalesce(jsonb_agg(jsonb_build_object('a', casino_name(r.x), 'b', casino_name(r.y), 'aw', r.xw, 'bw', r.yw, 'ties', r.ties, 'mine', p_uid in (r.x, r.y)) order by p_uid in (r.x, r.y) desc, r.last desc), '[]') from (
      select least(g.a, g.b) x, greatest(g.a, g.b) y, max(g.done_at) as last,
             count(*) filter (where sx.pts > sy.pts) xw, count(*) filter (where sy.pts > sx.pts) yw, count(*) filter (where sx.pts = sy.pts) ties
        from casino_grudges g join casino_grudge_sides sx on sx.grudge_id = g.id and sx.user_id = least(g.a, g.b) join casino_grudge_sides sy on sy.grudge_id = g.id and sy.user_id = greatest(g.a, g.b)
       where g.done_at is not null and casino_is_test(g.a) = tst group by 1, 2 order by max(g.done_at) desc limit 12) r),
    'players', (select coalesce(jsonb_agg(jsonb_build_object('team', casino_team_of(w.user_id), 'name', casino_name(w.user_id)) order by w.updated_at desc), '[]') from casino_wallets w
       where w.user_id <> p_uid and casino_team_of(w.user_id) is not null and casino_is_test(w.user_id) = tst));
end $$;

-- ---------------------------------------------------------------- the moves
-- Only rounds that begin after the start count, so nobody starts with a hand they can already see.
create or replace function public.casino_grudge_clear(p_uid uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not casino_extra_on('grudge') then raise exception 'casino: Grudge matches are off for now.' using errcode = 'P0001'; end if;
  if exists (select 1 from casino_grudge_sides s join casino_grudges g on g.id = s.grudge_id where s.user_id = p_uid and s.ended_at is null and g.off_at is null and g.ends_at > now()) then
    raise exception 'casino: Finish the match you''re in first.' using errcode = 'P0001'; end if;
  if exists (select 1 from casino_seats where user_id = p_uid and game in ('blackjack', 'race') and riding > 0) then
    raise exception 'casino: Finish the hand or race you''re in, then start.' using errcode = 'P0001'; end if;
end $$;
create or replace function public.casino_grudge_new(p_uid uuid, p_team bigint, p_game text) returns bigint language plpgsql volatile security definer set search_path = public as $$
declare o uuid; i bigint; g text := coalesce(p_game, 'any');
begin
  perform pg_advisory_xact_lock(hashtext('casino_grudge:' || p_uid));
  perform casino_grudge_clear(p_uid);
  if g not in ('any', 'blackjack', 'slots', 'roulette', 'race') then raise exception 'casino: pick a game' using errcode = 'P0001'; end if;
  if p_team is not null then
    select w.user_id into o from casino_wallets w where casino_team_of(w.user_id) = p_team and casino_is_test(w.user_id) = casino_is_test(p_uid);
    if o is null or o = p_uid then raise exception 'casino: They haven''t been in the casino yet.' using errcode = 'P0001'; end if;
    if exists (select 1 from casino_grudges x where x.done_at is null and x.off_at is null and x.ends_at > now() and ((x.a = p_uid and x.b = o) or (x.a = o and x.b = p_uid))) then
      raise exception 'casino: You two already have one going.' using errcode = 'P0001'; end if;
  end if;
  if (select count(*) from casino_grudges x where x.a = p_uid and x.done_at is null and x.off_at is null and x.ends_at > now()) >= 3 then
    raise exception 'casino: You have three out already. Let somebody answer one.' using errcode = 'P0001'; end if;
  perform casino_grudge_sweep();
  insert into casino_grudges (a, b, game, need, ends_at) values (p_uid, o, g, case g when 'race' then 5 else 10 end, now() + interval '3 days') returning id into i;
  insert into casino_grudge_sides (grudge_id, user_id) values (i, p_uid);
  return i;
end $$;
create or replace function public.casino_grudge_join(p_uid uuid, p_id bigint) returns void language plpgsql volatile security definer set search_path = public as $$
declare g casino_grudges;
begin
  perform pg_advisory_xact_lock(hashtext('casino_grudge:' || p_uid));
  perform casino_grudge_clear(p_uid);
  select * into g from casino_grudges where id = p_id for update;
  if g.id is null or g.a = p_uid or g.done_at is not null or g.off_at is not null or g.ends_at <= now() or casino_is_test(g.a) <> casino_is_test(p_uid) then
    raise exception 'casino: That one''s off the board.' using errcode = 'P0001'; end if;
  if g.b is not null and g.b <> p_uid then raise exception 'casino: Somebody else took that one.' using errcode = 'P0001'; end if;
  perform casino_grudge_sweep();
  update casino_grudges set b = p_uid, ends_at = greatest(ends_at, now() + interval '1 day') where id = g.id;   -- a day to finish, however late it was taken
  insert into casino_grudge_sides (grudge_id, user_id) values (g.id, p_uid);
end $$;

create or replace function public.casino_grudge_start(p_team bigint default null, p_game text default 'any') returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin perform casino_grudge_new(u, p_team, p_game); return casino_grudge_view(u); end $$;
create or replace function public.casino_grudge_take(p_id bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin perform casino_grudge_join(u, p_id); return casino_grudge_view(u); end $$;
-- No thanks: it leaves my screen for good and is up for anybody. Nobody is told who passed.
create or replace function public.casino_grudge_pass(p_id bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin
  update casino_grudges set passed = passed || u, b = case when b = u then null else b end
   where id = p_id and a <> u and (b = u or b is null) and u <> all (passed) and not exists (select 1 from casino_grudge_sides s where s.grudge_id = p_id and s.user_id = u);
  return casino_grudge_view(u);
end $$;
-- Out, any time: the match is off for both, and it counts for nobody.
create or replace function public.casino_grudge_quit(p_id bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin
  update casino_grudges g set off_at = now(), off_by = u where g.id = p_id and g.done_at is null and g.off_at is null and exists (select 1 from casino_grudge_sides s where s.grudge_id = g.id and s.user_id = u)
     and (select count(*) from casino_grudge_sides s where s.grudge_id = g.id and s.n >= g.need) < 2;
  perform casino_grudge_sweep();
  return casino_grudge_view(u);
end $$;

-- ---------------------------------------------------------------- Call a Game
create or replace function public.casino_calls_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not casino_extra_on('call') then return '{"on": false}'; end if;
  return jsonb_build_object('on', true, 'calls', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'game', c.game, 'at', c.at, 'by', casino_name(c.user_id), 'mine', c.user_id = p_uid,
      'in', exists (select 1 from casino_call_ins i where i.call_id = c.id and i.user_id = p_uid and i.out_at is null),
      'names', (select jsonb_agg(casino_name(i.user_id) order by i.in_at) from casino_call_ins i where i.call_id = c.id and i.out_at is null)) order by c.at, c.id), '[]')
    from (select * from casino_calls c where c.off_at is null and c.at > now() - interval '1 hour' and casino_is_test(c.user_id) = casino_is_test(p_uid) order by c.at, c.id limit 6) c));
end $$;
create or replace function public.casino_call_new(p_uid uuid, p_game text, p_at timestamptz) returns void language plpgsql volatile security definer set search_path = public as $$
declare i bigint;
begin
  if not casino_extra_on('call') then raise exception 'casino: Calling a game is off for now.' using errcode = 'P0001'; end if;
  if p_game is null or p_game not in ('blackjack', 'holdem', 'race') then raise exception 'casino: pick a game' using errcode = 'P0001'; end if;
  if p_at is null or p_at > now() + interval '7 days' then raise exception 'casino: Pick a time this week.' using errcode = 'P0001'; end if;
  perform casino_open_check(p_game); perform casino_open_check('floor');
  perform pg_advisory_xact_lock(hashtext('casino_call:' || p_uid));
  if exists (select 1 from casino_calls where user_id = p_uid and off_at is null and at > now()) then raise exception 'casino: You already called one. Call it off first.' using errcode = 'P0001'; end if;
  insert into casino_calls (user_id, game, at) values (p_uid, p_game, greatest(p_at, now())) returning id into i;
  insert into casino_call_ins (call_id, user_id) values (i, p_uid);
end $$;
create or replace function public.casino_call_answer(p_uid uuid, p_id bigint, p_in boolean) returns void language plpgsql volatile security definer set search_path = public as $$
declare c casino_calls;
begin
  select * into c from casino_calls where id = p_id and off_at is null and at > now() - interval '1 hour';
  if c.id is null or not casino_extra_on('call') or casino_is_test(c.user_id) <> casino_is_test(p_uid) then raise exception 'casino: That game''s off the board.' using errcode = 'P0001'; end if;
  if coalesce(p_in, false) then
    insert into casino_call_ins (call_id, user_id) values (p_id, p_uid) on conflict (call_id, user_id) do update set out_at = null where casino_call_ins.out_at is not null;
  elsif c.user_id = p_uid then update casino_calls set off_at = now() where id = p_id;   -- whoever called it calls it off
  else update casino_call_ins set out_at = now() where call_id = p_id and user_id = p_uid and out_at is null; end if;
end $$;
create or replace function public.casino_call(p_game text, p_at timestamptz) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin perform casino_call_new(u, p_game, p_at); return casino_calls_view(u); end $$;
create or replace function public.casino_call_in(p_id bigint, p_in boolean) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin perform casino_call_answer(u, p_id, p_in); return casino_calls_view(u); end $$;

-- What the page asks for: both, in one call, on its one background minute (casino_pulse).
create or replace function public.casino_friends() returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin return jsonb_build_object('grudge', casino_grudge_view(u), 'call', casino_calls_view(u)); end $$;

-- As 20261225170000, plus casino_friends.
create or replace function public.casino_pulse(p jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare out_ jsonb := '{}'; v jsonb; f text; path_ text := coalesce(current_setting('request.path', true), '');
  m text; d text; h text; c text;
begin
  -- the ones that write go last, so their locks are held the shortest
  foreach f in array array['casino_status', 'casino_history', 'casino_jackpots_view', 'casino_feed', 'casino_table_diamonds', 'casino_bowls', 'casino_offers', 'casino_friends', 'casino_here'] loop
    continue when not coalesce(p, '{}') ? f;
    begin
      if path_ <> '' then perform set_config('request.path', '/rpc/' || f, true); end if;   -- casino_door() goes by the name
      v := case f when 'casino_status' then public.casino_status() when 'casino_history' then public.casino_history(p #>> '{casino_history,p_game}')
        when 'casino_jackpots_view' then public.casino_jackpots_view()
        when 'casino_feed' then public.casino_feed() when 'casino_table_diamonds' then public.casino_table_diamonds()
        when 'casino_bowls' then public.casino_bowls() when 'casino_offers' then public.casino_offers() when 'casino_friends' then public.casino_friends()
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

-- As 20261224180000, plus how many numbers the bets cover ('cover'), so a spin that can hardly lose can be told from one that can.
create or replace function public.casino_roulette_resolve(p_uid uuid, p_wheel text, p_bets jsonb, p_pocket int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b jsonb; i int := 0; total bigint := 0; pay bigint := 0; amt bigint; cov int[]; wins jsonb := '[]'::jsonb;
        bets jsonb := '[]'::jsonb; b0 bigint; bal bigint; np int;
begin
  if p_wheel is null or p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  if p_bets is null or jsonb_typeof(p_bets) <> 'array' or jsonb_array_length(p_bets) < 1 or jsonb_array_length(p_bets) > 40 then
    raise exception 'casino: 1 to 40 bets a spin' using errcode = 'P0001';
  end if;
  np := case p_wheel when 'european' then 37 else 38 end;
  if p_pocket is null or p_pocket < 0 or p_pocket >= np then raise exception 'casino: bad pocket' using errcode = 'P0001'; end if;
  for b in select x from jsonb_array_elements(p_bets) x loop
    if jsonb_typeof(b->'amount') is distinct from 'number' or (b->>'amount') !~ '^[0-9]+$' then
      raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001';
    end if;
    amt := (b->>'amount')::bigint;
    if amt < 1 then raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001'; end if;
    cov := public.casino_roulette_cover(p_wheel, b);
    total := total + amt;
    bets := bets || jsonb_build_array(jsonb_build_object('kind', b->>'kind', 'nums', to_jsonb(cov), 'n', b->'n', 'amount', amt));
    if p_pocket = any(cov) then
      pay := pay + amt * (public.casino_roulette_pays(b->>'kind') + 1);
      wins := wins || jsonb_build_array(jsonb_build_object('i', i, 'kind', b->>'kind', 'amount', amt,
                'ret', amt * (public.casino_roulette_pays(b->>'kind') + 1)));
    end if;
    i := i + 1;
  end loop;
  b0 := public.casino_take_bet(p_uid, 'roulette', total, jsonb_build_object('bet', total, 'wheel', p_wheel, 'what', 'spin'));
  if pay > 0 then
    perform public.casino_apply(p_uid, 'roulette', pay, jsonb_build_object('bet', total, 'wheel', p_wheel, 'pocket', p_pocket));
  end if;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  perform public.casino_result_log(p_uid, 'roulette', p_wheel, total, bal - b0,   -- changed: b0 already has the bets out
    jsonb_build_object('pocket', p_pocket, 'wheel', p_wheel, 'bets', jsonb_array_length(p_bets), 'pay', pay,
      'cover', (select count(distinct x) from jsonb_array_elements(bets) q cross join lateral jsonb_array_elements_text(q->'nums') x)));
  return jsonb_build_object('pocket', p_pocket, 'label', case when p_pocket = 37 then '00' else p_pocket::text end,
    'color', case when p_pocket in (0, 37) then 'green' when public.casino_roulette_red(p_pocket) then 'red' else 'black' end,
    'wheel', p_wheel, 'total', total, 'payout', pay, 'paid', bal - b0, 'wins', wins, 'bets', bets, 'balance', bal);
end $$;

-- Who may call what: the page's own, and nothing else.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname ~ '^casino_(grudge_.*|calls_view|call|call_.*|friends|is_test|team_of|pulse|roulette_resolve)$') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_grudge_start', 'casino_grudge_take', 'casino_grudge_pass', 'casino_grudge_quit', 'casino_call', 'casino_call_in', 'casino_friends', 'casino_pulse') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
