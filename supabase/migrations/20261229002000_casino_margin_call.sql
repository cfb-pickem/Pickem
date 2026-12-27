-- Margin Call (Charlie, 2026-12-26): "The 10m club you should be able to trade on margin. If you go broke you should be able to margin
-- trade one hand of blackjack to get all your money back. If you lose that, you go back to 0 but your reload moving forward is 5k not
-- 1k and it should be 'your rich friends bailed you out'". docs/casino.md, "Margin Call". Off: tools/casino/friends.sh off margin.
--
-- "Win and he's back to $10m not his max." Reaching the $10 Million Club (wallet + riding, as its door counts) earns one hand, for the
-- day this player hits true zero with nothing riding anywhere: a fresh six-deck shoe, the table's own dealer rules, hit or stand (no
-- double, split, insurance).
--   win or blackjack  the balance is exactly 10,000,000
--   push              deal again, same shoe
--   lose              still 0, nothing owed, and every refill from then on is 5,000 instead of 1,000
--   no thanks         the usual refill
-- casino_runs remembers what's been earned; dealing (or passing) uses it up, under the wallet's lock, so two tabs, a reload or a
-- repeated request can't have two. A refill, a bailout or an arrest starts over: it takes a new climb to 10,000,000. Being put back at
-- 10,000,000 by a win doesn't earn the next one: the player has to get ahead of it by playing (chests, offers and the like don't count).
-- Chance of winning, pushes redealt, played by the book: 47.4% (exact and 600,000 simulated hands; tools/casino/margin_odds.py).

create table if not exists public.casino_runs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ten     boolean not null default false,     -- a margin hand is earned
  hundred boolean not null default false,     -- they were in the $100 Million Club (20261229004000)
  after   bigint);                            -- the ledger row of a margin win: the next hand has to be earned past it
create table if not exists public.casino_margin (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  status     text not null default 'playing' check (status in ('playing', 'won', 'lost', 'passed')),
  step       int not null default 0,          -- moves so far: a repeated tap carries an old number and changes nothing
  state      jsonb not null default '{}',     -- the shoe and the cards, never sent whole
  paid       bigint,
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  seen_at    timestamptz);
create unique index if not exists casino_margin_one_open on public.casino_margin (user_id) where status = 'playing';
create index if not exists casino_margin_user on public.casino_margin (user_id, id desc);
do $$ declare t text; begin
  foreach t in array array['casino_runs', 'casino_margin'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
create unique index if not exists casino_ledger_margin_once on public.casino_ledger ((note->>'margin')) where game = 'margin';

create or replace function public.casino_margin_odds() returns int language sql immutable as $$ select 47 $$;
create or replace function public.casino_refill(p_uid uuid) returns bigint language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from casino_margin where user_id = p_uid and status = 'lost') then 5000 else 1000 end::bigint
$$;
-- What's been earned, looked at after every move that settles (casino_vip_sync): writes only when it changes.
create or replace function public.casino_runs_mark(p_uid uuid, p_total bigint) returns void language plpgsql security definer set search_path = public as $$
declare q casino_runs; at_ bigint := (casino_vip_cfg()->>'tenm_at')::bigint; up boolean;
begin
  if p_total < at_ then return; end if;
  select * into q from casino_runs where user_id = p_uid;
  if q.ten and (q.hundred or p_total < 10 * at_) then return; end if;
  up := q.after is null or (p_total > at_ and exists (   -- ahead of the win by playing
    select 1 from (select sum(l.delta) over (order by l.id) as net from casino_ledger l where l.user_id = p_uid and l.id > q.after
      and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race', 'roulette', 'craps', 'sportsbook', 'jackpot', 'plinko', 'rocket')) x where x.net > 0));
  insert into casino_runs as c (user_id, ten, hundred) values (p_uid, up, p_total >= 10 * at_)
    on conflict (user_id) do update set ten = c.ten or up, hundred = c.hundred or excluded.hundred, after = case when up then null else c.after end
    where (c.ten or up, c.hundred or excluded.hundred) is distinct from (c.ten, c.hundred);
end $$;
-- a refill, a bailout or an arrest: a new run
create or replace function public.casino_runs_reset_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update casino_runs set ten = false, hundred = false, after = null where user_id = new.user_id and (ten or hundred or after is not null);
  return null;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_runs_reset' and tgrelid = 'public.casino_ledger'::regclass) then
    create trigger casino_runs_reset after insert on public.casino_ledger for each row
      when (new.game in ('broke', 'bailout') or (new.game = 'seizure' and new.delta < 0)) execute function public.casino_runs_reset_trg();
  end if;
end $$;
-- Whoever has been there on the run they're on now counts from the start.
insert into public.casino_runs (user_id, ten, hundred)
  select w.user_id, true, greatest(m.high, public.casino_total(w.user_id)) >= 100000000 from public.casino_wallets w
   cross join lateral (select coalesce(max(l.balance_after), 0) as high from public.casino_ledger l where l.user_id = w.user_id
     and l.id >= coalesce((select max(id) from public.casino_ledger b where b.user_id = w.user_id and (b.game in ('welcome', 'broke') or (b.game = 'seizure' and b.delta < 0))), 0)) m
   where greatest(m.high, public.casino_total(w.user_id)) >= 10000000
  on conflict (user_id) do nothing;

-- A tax ('tax' in the ledger, casino-tiers) is not going broke: it never opens a margin call or a bailout, whatever it leaves.
create or replace function public.casino_taxed_out(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select game = 'tax' from casino_ledger where user_id = p_uid order by id desc limit 1), false)
$$;
-- What a win would make the balance, or null: no offer. The one place that decides.
create or replace function public.casino_margin_offer(p_uid uuid) returns bigint language plpgsql stable security definer set search_path = public as $$
begin
  if not casino_extra_on('margin') or coalesce((select balance from casino_wallets where user_id = p_uid), -1) <> 0
     or not coalesce((select ten from casino_runs where user_id = p_uid), false)
     or casino_riding(p_uid) <> 0 or casino_in_custody(p_uid) or casino_taxed_out(p_uid) then return null; end if;
  return (casino_vip_cfg()->>'tenm_at')::bigint;
end $$;
create or replace function public.casino_margin_waits(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_margin where user_id = p_uid and status = 'playing') or casino_margin_offer(p_uid) is not null
$$;

-- The page's view: the hand without the shoe, and the dealer's second card only once it's turned over.
create or replace function public.casino_margin_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m casino_margin; o bigint; d int[]; hand jsonb;
begin
  select * into m from casino_margin where user_id = p_uid and (status = 'playing' or (status in ('won', 'lost') and seen_at is null)) order by id desc limit 1;
  if m.id is not null then
    d := casino_bj_ints(m.state->'dealer');
    if m.status = 'playing' then d := d[1:1]; end if;
    hand := jsonb_build_object('id', m.id, 'status', m.status, 'step', m.step, 'back', (casino_vip_cfg()->>'tenm_at')::bigint, 'me', m.state->'me', 'dealer', to_jsonb(d),
      'pushes', coalesce(m.state->'pushes', '[]'::jsonb));
  else o := casino_margin_offer(p_uid); end if;
  if hand is null and o is null and casino_refill(p_uid) = 1000 then return null; end if;
  return jsonb_strip_nulls(jsonb_build_object('hand', hand, 'offer', o, 'odds', case when o is not null or hand is not null then casino_margin_odds() end,
    'refill', casino_refill(p_uid)));
end $$;

-- Two up, two down, as the table deals. A natural on either side ends it there; a push goes straight into the next deal.
create or replace function public.casino_margin_deal_cards(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
declare m casino_margin; st jsonb; a int; u int; b int; h int;
begin
  select * into m from casino_margin where id = p_id for update;
  st := m.state;
  select x.st, x.card into st, a from casino_bj_draw(st) x;
  select x.st, x.card into st, u from casino_bj_draw(st) x;
  select x.st, x.card into st, b from casino_bj_draw(st) x;
  select x.st, x.card into st, h from casino_bj_draw(st) x;
  update casino_margin set state = st || jsonb_build_object('me', jsonb_build_array(a, b), 'dealer', jsonb_build_array(u, h)) where id = p_id;
  if casino_bj_natural(array[a, b]) or casino_bj_natural(array[u, h]) then perform casino_margin_finish(p_id); end if;
end $$;
create or replace function public.casino_margin_finish(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
declare m casino_margin; st jsonb; me int[]; d int[]; c int; r text; give bigint;
begin
  select * into m from casino_margin where id = p_id and status = 'playing' for update;
  if m.id is null then return; end if;
  st := m.state; me := casino_bj_ints(st->'me'); d := casino_bj_ints(st->'dealer');
  if casino_bj_total(me) <= 21 and not casino_bj_natural(me) and not casino_bj_natural(d) then
    while casino_bj_total(d) < 17 loop
      select x.st, x.card into st, c from casino_bj_draw(st) x;
      d := d || c;
    end loop;
  end if;
  st := st || jsonb_build_object('dealer', to_jsonb(d));
  r := casino_bj_settle2(jsonb_build_object('cards', to_jsonb(me), 'bet', 2), d)->>'result';
  if r = 'push' then
    update casino_margin set step = step + 1,
      state = (st - 'me' - 'dealer') || jsonb_build_object('pushes', coalesce(st->'pushes', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('me', to_jsonb(me), 'dealer', to_jsonb(d))))
     where id = p_id;
    perform casino_margin_deal_cards(p_id);
    return;
  end if;
  if r in ('win', 'blackjack') then
    give := greatest(0, (casino_vip_cfg()->>'tenm_at')::bigint - casino_total(m.user_id));   -- exactly ten million, whatever it was before
    update casino_margin set status = 'won', state = st, paid = give, done_at = now() where id = p_id;
    if give > 0 then perform casino_apply(m.user_id, 'margin', give, jsonb_build_object('margin', m.id)); end if;
    update casino_runs set after = coalesce((select max(id) from casino_ledger where user_id = m.user_id), 0) where user_id = m.user_id;
  else
    update casino_margin set status = 'lost', state = st, paid = 0, done_at = now() where id = p_id;
    perform casino_vip_sync(m.user_id);   -- the Players Clubs' own reload waited for the hand: now it's 5,000
  end if;
end $$;

create or replace function public.casino_margin_state() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin return casino_margin_view(casino_require_loser()); end $$;
-- p_shoe is for the tests; the page's one has no such door.
create or replace function public.casino_margin_start(p_uid uuid, p_shoe int[] default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare o bigint; i bigint;
begin
  perform 1 from casino_wallets where user_id = p_uid for update;   -- one at a time, whichever tab or phone
  o := casino_margin_offer(p_uid);
  if o is null then return casino_margin_view(p_uid); end if;
  update casino_runs set ten = false where user_id = p_uid and ten;   -- used, whatever happens next
  insert into casino_margin (user_id, state) values (p_uid, casino_bj_shoe(null, p_shoe)) returning id into i;
  perform casino_margin_deal_cards(i);
  return casino_margin_view(p_uid);
end $$;
create or replace function public.casino_margin_deal() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin perform casino_open_check('blackjack'); return casino_margin_start(u); end $$;
create or replace function public.casino_margin_act(p_move text, p_step int) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := casino_require_loser(); m casino_margin; st jsonb; me int[]; c int;
begin
  if p_move is null or p_move not in ('hit', 'stand') then raise exception 'casino: hit or stand' using errcode = 'P0001'; end if;
  perform 1 from casino_wallets where user_id = u for update;
  select * into m from casino_margin where user_id = u and status = 'playing' for update;
  if m.id is not null and m.step = p_step then
    update casino_margin set step = step + 1 where id = m.id;
    if p_move = 'hit' then
      select x.st, x.card into st, c from casino_bj_draw(m.state) x;
      me := casino_bj_ints(m.state->'me') || c;
      update casino_margin set state = st || jsonb_build_object('me', to_jsonb(me)) where id = m.id;
    end if;
    if p_move = 'stand' or casino_bj_total(me) >= 21 then perform casino_margin_finish(m.id); end if;
  end if;
  return casino_margin_view(u);
end $$;
-- No thanks: the usual refill, and the hand is gone.
create or replace function public.casino_margin_pass() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := casino_require_loser(); o bigint;
begin
  perform 1 from casino_wallets where user_id = u for update;
  o := casino_margin_offer(u);
  if o is not null then
    update casino_runs set ten = false where user_id = u and ten;
    insert into casino_margin (user_id, status, done_at, seen_at) values (u, 'passed', now(), now());
    perform casino_vip_sync(u);
  end if;
  return casino_margin_view(u);
end $$;
create or replace function public.casino_margin_seen() returns void language sql security definer set search_path = public as $$
  update casino_margin set seen_at = now() where user_id = auth.uid() and status in ('won', 'lost') and seen_at is null
$$;

create or replace function public.casino_extras_view(p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('punish', casino_punish_due(p_uid), 'margin', casino_margin_view(p_uid))
$$;

-- ---------------------------------------------------------------- the refills, the amount is the player's own (1,000, or 5,000 once bailed out)
create or replace function public.casino_broke(p_phrase text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; b bigint; want text := public.casino_reload_phrase();
begin
  u := public.casino_require_loser();
  select balance into b from public.casino_wallets where user_id = u for update;
  if public.casino_phrase_norm(p_phrase) <> public.casino_phrase_norm(want) then
    return jsonb_build_object('ok', false, 'reason', 'phrase', 'balance', b, 'phrase', want,
                              'diamond', public.casino_diamond_view(u));
  end if;
  if b <> 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_broke', 'balance', b, 'phrase', want,
                              'diamond', public.casino_diamond_view(u));
  end if;
  if public.casino_riding(u) > 0 then
    return jsonb_build_object('ok', false, 'reason', 'open_hand', 'balance', b, 'phrase', want,
                              'diamond', public.casino_diamond_view(u));
  end if;
  if exists (select 1 from public.casino_margin where user_id = u and status = 'playing') then   -- the margin hand first
    return jsonb_build_object('ok', false, 'reason', 'open_hand', 'balance', b, 'phrase', want,
                              'diamond', public.casino_diamond_view(u));
  end if;
  b := public.casino_apply(u, 'broke', public.casino_refill(u), null);
  update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = u;
  return jsonb_build_object('ok', true, 'balance', b, 'phrase', want, 'diamond', public.casino_diamond_view(u));
end $$;
-- As 20261223210000, but a margin hand (or the offer of one) holds the club's own reload, and it pays the player's own amount.
create or replace function public.casino_vip_sync(p_uid uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; bal bigint; rid bigint;
        at_ bigint := (c->>'at')::bigint; which text;
begin
  select balance into bal from public.casino_wallets where user_id = p_uid;
  if bal is null then return; end if;
  rid := public.casino_riding(p_uid);
  tot := bal + rid;
  select * into v from public.casino_vip where user_id = p_uid for update;
  if v.user_id is null then
    if tot < at_ then return; end if;   -- nothing to track yet
    insert into public.casino_vip (user_id) values (p_uid) on conflict (user_id) do nothing;
    select * into v from public.casino_vip where user_id = p_uid for update;
  end if;
  perform public.casino_runs_mark(p_uid, tot);
  -- under 10M the room is the main floor again (the total here is final: deferred trigger)
  if tot < (c->>'tenm_at')::bigint then
    update public.casino_wallets set room = 'main' where user_id = p_uid and room = 'tenm';
  end if;
  if tot >= at_ then
    if v.status in ('none', 'out') then
      update public.casino_vip set status = 'invited', invite_no = invite_no + 1, updated_at = now() where user_id = p_uid;
    end if;
  else
    if v.status = 'invited' then
      update public.casino_vip set status = 'none', updated_at = now() where user_id = p_uid;
    elsif v.status in ('vegas', 'evil') then
      update public.casino_vip
         set status = 'out', kick_no = kick_no + 1, kick_from = v.status, kicked_at = now(), updated_at = now()
       where user_id = p_uid;
      -- off the VIP floor: the room is the main floor again (a seat at a table is his to keep)
      update public.casino_wallets set room = 'main' where user_id = p_uid and room in ('vegas', 'evil');
    end if;
    -- the Players Clubs: broke (0, nothing riding) -> 1,000 by itself, counted as a reload
    if bal = 0 and rid = 0 and (v.club_at is not null or v.evil_club_at is not null)
       and not public.casino_in_custody(p_uid) and not public.casino_margin_waits(p_uid) then
      which := case when v.club_at is not null and not public.casino_evil_only(p_uid) then 'players' else 'evil' end;
      perform public.casino_apply(p_uid, 'broke', greatest((c->>'club_reload')::bigint, public.casino_refill(p_uid)),
        jsonb_build_object('auto', 'players club auto-reload', 'club', which));
      update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = p_uid;
    end if;
  end if;
exception when others then
  raise warning 'casino_vip_sync(%): %', p_uid, sqlerrm;
end $$;
-- Picky's own card: a won margin hand isn't a game he lost, it's more like a refill.
create or replace function public.casino_house()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with g as (
    select c.game, -sum(c.delta) as net
      from public.casino_ledger c
     where c.game not in ('welcome', 'broke', 'test', 'margin', 'bailout')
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

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'casino\_margin\_%' or p.proname like 'casino\_runs\_%' or p.proname in ('casino_refill', 'casino_taxed_out', 'casino_extras_view')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_margin_state', 'casino_margin_deal', 'casino_margin_act', 'casino_margin_pass', 'casino_margin_seen') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
