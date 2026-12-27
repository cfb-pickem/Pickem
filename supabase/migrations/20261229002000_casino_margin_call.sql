-- Margin Call (Charlie, 2026-12-26): "The 10m club you should be able to trade on margin. If you go broke you should be able to margin
-- trade one hand of blackjack to get all your money back. If you lose that, you go back to 0 but your reload moving forward is 5k not
-- 1k and it should be 'your rich friends bailed you out'". docs/casino.md, "Margin Call". Off: tools/casino/friends.sh off margin.
--
-- A RUN is everything since the last refill (or walking in, or an arrest). A run that touched 10,000,000 and hits true zero, nothing
-- riding anywhere, gets one hand: a fresh six-deck shoe, the table's own dealer rules, hit or stand (no double, split, insurance).
--   win or blackjack  the balance goes back to the run's high mark, read from the ledger, never past it
--   push              deal again, same shoe
--   lose              still 0, nothing owed, and every refill from then on is 5,000 instead of 1,000
--   no thanks         the usual refill
-- One hand a run is a unique key, not a promise: two tabs, a reload or a repeated request all land on the same row. A win doesn't
-- start a new run, so the next hand has to be earned with a new climb to 10,000,000.
-- Chance of winning it, pushes redealt, played by the book: 47.4% (exact and 600,000 simulated hands; tools/casino/margin_odds.py).

create table if not exists public.casino_margin (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  run        bigint not null,                 -- the ledger row the run started on
  high       bigint not null,                 -- the run's high mark when the hand was dealt
  status     text not null default 'playing' check (status in ('playing', 'won', 'lost', 'passed')),
  step       int not null default 0,          -- moves so far: a repeated tap carries an old number and changes nothing
  state      jsonb not null default '{}',     -- the shoe and the cards, never sent whole
  paid       bigint,
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  seen_at    timestamptz,
  unique (user_id, run));
alter table public.casino_margin enable row level security;
revoke all on public.casino_margin from public, anon, authenticated;
grant all on public.casino_margin to service_role;
create unique index if not exists casino_ledger_margin_once on public.casino_ledger ((note->>'margin')) where game = 'margin';

create or replace function public.casino_margin_odds() returns int language sql immutable as $$ select 47 $$;
create or replace function public.casino_refill(p_uid uuid) returns bigint language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from casino_margin where user_id = p_uid and status = 'lost') then 5000 else 1000 end::bigint
$$;
create or replace function public.casino_margin_run(p_uid uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(max(id), 0) from casino_ledger where user_id = p_uid and (game in ('welcome', 'broke') or (game = 'seizure' and delta < 0))
$$;
-- What a yes would put back, or null: no offer. The one place that decides.
create or replace function public.casino_margin_offer(p_uid uuid) returns bigint language plpgsql stable security definer set search_path = public as $$
declare r bigint; h bigint;
begin
  if not casino_extra_on('margin') or coalesce((select balance from casino_wallets where user_id = p_uid), -1) <> 0
     or casino_riding(p_uid) <> 0 or casino_in_custody(p_uid) then return null; end if;
  r := casino_margin_run(p_uid);
  if exists (select 1 from casino_margin where user_id = p_uid and run = r) then return null; end if;
  select max(balance_after) into h from casino_ledger where user_id = p_uid and id >= r;
  return case when h >= (casino_vip_cfg()->>'tenm_at')::bigint then h end;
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
    hand := jsonb_build_object('id', m.id, 'status', m.status, 'step', m.step, 'back', m.high, 'me', m.state->'me', 'dealer', to_jsonb(d),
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
    give := greatest(0, m.high - casino_total(m.user_id));   -- back to the high mark, never past it
    update casino_margin set status = 'won', state = st, paid = give, done_at = now() where id = p_id;
    if give > 0 then perform casino_apply(m.user_id, 'margin', give, jsonb_build_object('margin', m.id, 'high', m.high)); end if;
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
  insert into casino_margin (user_id, run, high, state) values (p_uid, casino_margin_run(p_uid), o, casino_bj_shoe(null, p_shoe))
    on conflict (user_id, run) do nothing returning id into i;
  if i is not null then perform casino_margin_deal_cards(i); end if;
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
-- No thanks: the usual refill, and this run's hand is gone.
create or replace function public.casino_margin_pass() returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := casino_require_loser(); o bigint;
begin
  perform 1 from casino_wallets where user_id = u for update;
  o := casino_margin_offer(u);
  if o is not null then
    insert into casino_margin (user_id, run, high, status, done_at, seen_at) values (u, casino_margin_run(u), o, 'passed', now(), now()) on conflict (user_id, run) do nothing;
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
-- Picky's own card: a won margin hand puts back what he'd already won, like a refill it isn't a game he lost.
create or replace function public.casino_house()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with g as (
    select c.game, -sum(c.delta) as net
      from public.casino_ledger c
     where c.game not in ('welcome', 'broke', 'test', 'margin')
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
      and (p.proname like 'casino\_margin\_%' or p.proname in ('casino_refill', 'casino_extras_view')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_margin_state', 'casino_margin_deal', 'casino_margin_act', 'casino_margin_pass', 'casino_margin_seen') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
