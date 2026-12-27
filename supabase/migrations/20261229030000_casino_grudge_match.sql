-- Grudge Match (2026-12-27; docs/casino.md, "Grudge Match"). Two players, ten rounds each, at any table and any stake, now or a day apart.
-- A round is worth what it won or lost in BETS, not chips (an even-money win +1, a loss -1, 35 to 1 +35), so a refill of 1,000 plays a
-- balance of 5 million even and betting bigger does nothing. It reads rounds people play anyway: no odds, payout or balance changes. The prize
-- is the name on the board (chips would be farmed with a second login). Additive only. Off until: tools/casino/friends.sh on grudge.
create table if not exists public.casino_grudges (
  id         bigserial primary key,
  a          uuid not null references auth.users(id) on delete cascade,   -- who put it up
  b          uuid references auth.users(id) on delete cascade,            -- null: whoever takes it
  game       text not null default 'any' check (game in ('any', 'blackjack', 'slots', 'roulette', 'race')),
  need       int not null check (need between 1 and 20),
  line       int not null default 0 check (line between 0 and 20),        -- which of the page's lines goes with it
  passed     uuid[] not null default '{}',                                -- said no thanks: they aren't shown it again
  created_at timestamptz not null default now(),
  ends_at    timestamptz not null,
  done_at    timestamptz,
  won        uuid,                                                        -- done and null: a tie
  how        text check (how in ('score', 'walked', 'time')),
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

do $$ declare t text; begin
  foreach t in array array['casino_grudges', 'casino_grudge_sides'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  revoke all on sequence public.casino_grudges_id_seq from public, anon, authenticated;
end $$;
insert into public.casino_extras_cfg (part, enabled) values ('grudge', false) on conflict do nothing;

create or replace function public.casino_team_of(p_uid uuid) returns bigint language sql stable security definer set search_path = public as $$
  select t.team_id from teams t where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1   -- as casino_name
$$;

-- What one settled round was worth, in bets, to one decimal. Null: it doesn't count (under 100). Blackjack: the hand with its splits and
-- doubles; side bets and insurance are their own thing. Everywhere else: what the game itself paid, without jackpots or anybody's room or
-- Diamond bonus, so everybody's round is worth the same.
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
    return round(coalesce((p_sum->>'pay')::numeric, 0) / p_bet - 1, 1);
  elsif p_game = 'race' then
    return round((select coalesce(sum((b->>'payout')::numeric), 0) from jsonb_array_elements(p_sum->'bets') b) / p_bet - 1, 1);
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

-- Both cards in: most bets won. Time's up: whoever finished beats whoever started and didn't; nobody else gets a result.
create or replace function public.casino_grudge_sweep() returns void language sql volatile security definer set search_path = public as $$
  update casino_grudges g set done_at = now(), how = 'score', won = case when x.pts > y.pts then x.user_id when y.pts > x.pts then y.user_id end
    from casino_grudge_sides x, casino_grudge_sides y
   where g.done_at is null and g.off_at is null and x.grudge_id = g.id and x.user_id = g.a and y.grudge_id = g.id and y.user_id = g.b and x.n >= g.need and y.n >= g.need;
  update casino_grudges g set done_at = now(), how = 'time', won = x.user_id
    from casino_grudge_sides x, casino_grudge_sides y
   where g.done_at is null and g.off_at is null and g.ends_at <= now() and x.grudge_id = g.id and y.grudge_id = g.id and x.user_id <> y.user_id and x.n >= g.need and y.n between 1 and g.need - 1;
  update casino_grudge_sides s set ended_at = now() from casino_grudges g where s.ended_at is null and g.id = s.grudge_id and (g.off_at is not null or g.done_at is not null or g.ends_at <= now());
$$;
-- The other card shows only as far as I've played mine: nobody chases a number the other one couldn't see, live or a day later.
create or replace function public.casino_grudge_row(g public.casino_grudges, p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid := case when g.a = p_uid then g.b else g.a end; m casino_grudge_sides; t casino_grudge_sides; seen int; tp numeric;
begin
  select * into m from casino_grudge_sides where grudge_id = g.id and user_id = p_uid;
  if o is not null then select * into t from casino_grudge_sides where grudge_id = g.id and user_id = o; end if;
  seen := case when g.done_at is not null then coalesce(t.n, 0) else least(coalesce(t.n, 0), coalesce(m.n, 0)) end;
  select coalesce(sum((e->>'p')::numeric), 0) into tp from jsonb_array_elements(coalesce(t.log, '[]')) with ordinality q(e, k) where k <= seen;
  return jsonb_build_object('id', g.id, 'game', g.game, 'need', g.need, 'line', g.line, 'ends_at', g.ends_at, 'mine', g.a = p_uid,
    'opp', case when o is not null then casino_name(o) end, 'team', case when o is not null then casino_team_of(o) end,
    'me', case when m.user_id is not null then jsonb_build_object('n', m.n, 'pts', m.pts, 'log', m.log) end,
    'them', case when t.user_id is not null then jsonb_build_object('n', seen, 'pts', tp, 'done', t.n >= g.need,
      'log', (select coalesce(jsonb_agg(e order by k), '[]') from jsonb_array_elements(t.log) with ordinality q(e, k) where k <= seen)) end,
    'state', case when g.off_at is not null then 'off' when g.done_at is not null then 'done' when m.user_id is null then 'open' when m.n < g.need then 'playing' else 'waiting' end,
    'how', g.how, 'won', case when g.done_at is null then null when g.won is null then 'tie' when g.won = p_uid then 'me' else 'them' end, 'at', coalesce(g.done_at, g.off_at));
end $$;
create or replace function public.casino_grudge_view(p_uid uuid) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare tst boolean := casino_is_test(p_uid);   -- throwaway test players only ever meet each other
begin
  if not casino_extra_on('grudge') then return '{"on": false}'; end if;
  if exists (select 1 from casino_grudges where done_at is null and off_at is null) then perform casino_grudge_sweep(); end if;
  return jsonb_build_object('on', true, 'stamp', casino_grudge_stamp(p_uid),
    'playing', (select casino_grudge_row(g, p_uid) from casino_grudges g join casino_grudge_sides s on s.grudge_id = g.id where s.user_id = p_uid and s.ended_at is null),
    -- somebody else's, for me to take: the ones with my name on them first
    'incoming', (select coalesce(jsonb_agg(casino_grudge_row(g, p_uid) || jsonb_build_object('named', g.b is not null) order by g.b is null, g.id), '[]') from (
      select g.* from casino_grudges g where g.done_at is null and g.off_at is null and g.ends_at > now() and g.a <> p_uid and (g.b = p_uid or (g.b is null and p_uid <> all (g.passed)))
         and not exists (select 1 from casino_grudge_sides s where s.grudge_id = g.id and s.user_id = p_uid) and casino_is_test(g.a) = tst order by g.b is null, g.id limit 6) g),
    'waiting', (select coalesce(jsonb_agg(casino_grudge_row(g, p_uid) order by g.id), '[]') from casino_grudges g join casino_grudge_sides s on s.grudge_id = g.id and s.user_id = p_uid
       where g.done_at is null and g.off_at is null and g.ends_at > now() and s.n >= g.need),
    'recent', (select coalesce(jsonb_agg(casino_grudge_row(g, p_uid) order by g.done_at desc, g.id desc), '[]') from (
      select g.* from casino_grudges g where g.done_at > now() - interval '7 days' and p_uid in (g.a, g.b) order by g.done_at desc, g.id desc limit 4) g),
    -- everybody against everybody, ever
    'rivals', (select coalesce(jsonb_agg(jsonb_build_object('a', casino_name(r.x), 'b', casino_name(r.y), 'aw', r.xw, 'bw', r.yw, 'ties', r.ties, 'mine', p_uid in (r.x, r.y)) order by p_uid in (r.x, r.y) desc, r.last desc), '[]') from (
      select least(g.a, g.b) x, greatest(g.a, g.b) y, max(g.done_at) as last, count(*) filter (where g.won = least(g.a, g.b)) xw, count(*) filter (where g.won = greatest(g.a, g.b)) yw, count(*) filter (where g.won is null) ties
        from casino_grudges g where g.done_at is not null and casino_is_test(g.a) = tst group by 1, 2 order by max(g.done_at) desc limit 12) r),
    'players', (select coalesce(jsonb_agg(jsonb_build_object('team', casino_team_of(w.user_id), 'name', casino_name(w.user_id)) order by w.updated_at desc), '[]') from casino_wallets w
       where w.user_id <> p_uid and casino_team_of(w.user_id) is not null and casino_is_test(w.user_id) = tst));
end $$;
-- In every casino_status (null: off). It changes when there's something new for this player, so the page asks for the rest only then.
create or replace function public.casino_grudge_stamp(p_uid uuid) returns text language sql stable security definer set search_path = public as $$
  select case when casino_extra_on('grudge') then coalesce((select md5(string_agg(concat_ws(':', g.id, g.b, g.done_at, g.off_at,
      (select string_agg(s.user_id || '=' || case when s.user_id = p_uid or s.n >= g.need then s.n else -1 end, ',' order by s.user_id) from casino_grudge_sides s where s.grudge_id = g.id)), ' ' order by g.id))
    from casino_grudges g where g.created_at > now() - interval '9 days' and (p_uid in (g.a, g.b) or g.b is null) and coalesce(g.done_at, g.off_at, now()) > now() - interval '1 day' and p_uid <> all (g.passed)), '0') end
$$;

-- Only rounds that begin after the start count, so nobody starts with a hand they can already see.
create or replace function public.casino_grudge_clear(p_uid uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not casino_extra_on('grudge') then raise exception 'casino: Grudge matches are off for now.' using errcode = 'P0001'; end if;
  if exists (select 1 from casino_grudge_sides s join casino_grudges g on g.id = s.grudge_id where s.user_id = p_uid and s.ended_at is null and g.off_at is null and g.ends_at > now()) then
    raise exception 'casino: Finish the match you''re in first.' using errcode = 'P0001'; end if;
  if exists (select 1 from casino_seats where user_id = p_uid and game in ('blackjack', 'race') and riding > 0) then
    raise exception 'casino: Finish the hand or race you''re in, then start.' using errcode = 'P0001'; end if;
end $$;
create or replace function public.casino_grudge_new(p_uid uuid, p_team bigint, p_game text, p_line int) returns bigint language plpgsql volatile security definer set search_path = public as $$
declare o uuid; i bigint; g text := coalesce(p_game, 'any');
begin
  perform pg_advisory_xact_lock(hashtext('casino_grudge:' || p_uid));
  perform casino_grudge_clear(p_uid);
  if g not in ('any', 'blackjack', 'slots', 'roulette', 'race') then raise exception 'casino: pick a game' using errcode = 'P0001'; end if;
  perform casino_grudge_sweep();
  -- Playing a card, not liking it and starting over isn't a match: calling one off after playing costs the rest of the day.
  if exists (select 1 from casino_grudges x join casino_grudge_sides s on s.grudge_id = x.id and s.user_id = p_uid where x.off_by = p_uid and s.n > 0 and x.off_at > now() - interval '12 hours') then
    raise exception 'casino: You called one off after playing it. New ones open up again in a few hours. You can still take somebody else''s.' using errcode = 'P0001'; end if;
  if p_team is not null then
    select w.user_id into o from casino_wallets w where casino_team_of(w.user_id) = p_team and casino_is_test(w.user_id) = casino_is_test(p_uid) limit 1;
    if o is null or o = p_uid then raise exception 'casino: They haven''t been in the casino yet.' using errcode = 'P0001'; end if;
    if exists (select 1 from casino_grudges x where x.done_at is null and x.off_at is null and x.ends_at > now() and ((x.a = p_uid and x.b = o) or (x.a = o and x.b = p_uid))) then
      raise exception 'casino: You two already have one going.' using errcode = 'P0001'; end if;
  end if;
  if (select count(*) from casino_grudges x where x.a = p_uid and x.done_at is null and x.off_at is null and x.ends_at > now()) >= 3 then
    raise exception 'casino: You have three out already. Let somebody answer one.' using errcode = 'P0001'; end if;
  insert into casino_grudges (a, b, game, need, line, ends_at) values (p_uid, o, g, case g when 'race' then 5 else 10 end, least(greatest(coalesce(p_line, 0), 0), 20), now() + interval '3 days') returning id into i;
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
  update casino_grudges set b = p_uid, ends_at = greatest(ends_at, now() + interval '1 day') where id = g.id;   -- at least a day to finish
  insert into casino_grudge_sides (grudge_id, user_id) values (g.id, p_uid);
end $$;

create or replace function public.casino_grudge_state() returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin return casino_grudge_view(casino_require_loser()); end $$;
create or replace function public.casino_grudge_start(p_team bigint default null, p_game text default 'any', p_line int default 0) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin perform casino_grudge_new(u, p_team, p_game, p_line); return casino_grudge_view(u); end $$;
create or replace function public.casino_grudge_take(p_id bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin perform casino_grudge_join(u, p_id); return casino_grudge_view(u); end $$;
-- No thanks: it leaves my screen for good and is up for anybody. Nobody is told who passed.
create or replace function public.casino_grudge_pass(p_id bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin
  update casino_grudges set passed = passed || u, b = case when b = u then null else b end
   where id = p_id and a <> u and (b = u or b is null) and u <> all (passed) and done_at is null and off_at is null and not exists (select 1 from casino_grudge_sides s where s.grudge_id = p_id and s.user_id = u);
  return casino_grudge_view(u);
end $$;
-- Out, any time. Nobody took it yet, or I haven't played a round: it's nothing. I've played some and they're in it: they win.
create or replace function public.casino_grudge_leave(p_uid uuid, p_id bigint) returns void language plpgsql volatile security definer set search_path = public as $$
declare g casino_grudges; m casino_grudge_sides; t casino_grudge_sides;
begin
  select * into g from casino_grudges where id = p_id and p_uid in (a, b) for update;
  perform casino_grudge_sweep();
  select * into g from casino_grudges where id = p_id;
  select * into m from casino_grudge_sides where grudge_id = p_id and user_id = p_uid for update;
  if g.id is null or m.user_id is null or g.done_at is not null or g.off_at is not null then return; end if;
  select * into t from casino_grudge_sides where grudge_id = p_id and user_id <> p_uid;
  if t.user_id is null then update casino_grudges set off_at = now(), off_by = p_uid where id = p_id;
  elsif m.n = 0 and g.b = p_uid then   -- took it, never played: back on the board
    delete from casino_grudge_sides where grudge_id = p_id and user_id = p_uid;
    update casino_grudges set b = null, passed = passed || p_uid where id = p_id;
  elsif m.n = 0 then update casino_grudges set off_at = now(), off_by = p_uid where id = p_id;
  elsif m.n >= g.need then raise exception 'casino: Your card is in. It''s up to them now.' using errcode = 'P0001';
  else update casino_grudges set done_at = now(), how = 'walked', won = t.user_id where id = p_id; end if;
  perform casino_grudge_sweep();
end $$;
create or replace function public.casino_grudge_quit(p_id bigint) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser(); begin perform casino_grudge_leave(u, p_id); return casino_grudge_view(u); end $$;

-- As 20261229004000, plus the stamp.
create or replace function public.casino_extras_view(p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('punish', casino_punish_due(p_uid), 'margin', casino_margin_view(p_uid), 'bail', casino_bailout_view(p_uid), 'club100', casino_club100_view(p_uid), 'grudge', casino_grudge_stamp(p_uid))
$$;

-- Who may call what: the page's own, and nothing else.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname ~ '^casino_grudge_' or p.proname in ('casino_team_of', 'casino_extras_view')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_grudge_state', 'casino_grudge_start', 'casino_grudge_take', 'casino_grudge_pass', 'casino_grudge_quit') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
