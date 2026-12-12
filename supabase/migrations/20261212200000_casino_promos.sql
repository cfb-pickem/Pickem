-- Picky's promo desk (Charlie, 2026-12-12): casino-style offers that bring players back.
-- Play money only. Additive and re-runnable: new tables, new functions, new triggers.
-- No DROP / DELETE / TRUNCATE anywhere, including function bodies.
--
-- One table of offers, one redeem RPC. Every offer has its own id, an expiry, and is
-- single-use (status moves offered -> used, or offered -> armed -> used, under a row
-- lock). Every chip it pays goes through casino_apply (game 'promo', note.offer = id),
-- so it lands in the ledger like everything else and the house pays for it.
--
-- Mechanics (`mech`) and the campaign kinds that use them (`kind`, casino_promo_kinds()):
--   chips        free_chips, comeback, streak   redeem = +amount right away
--   reload_match reload_match, tier_push        redeem arms it; the next reload (statement or
--                                               Players Club auto) pays (mult-1) x more, up to cap
--   insurance    insurance                      redeem arms it; the next losing blackjack hand
--                                               is refunded up to cap
--   free_spins   free_spins                     redeem arms N spins at a fixed bet (casino_promo_spin)
--   win_boost    vegas_teaser                   redeem arms it; the next winning slots / video
--                                               poker / blackjack / race payout gets +pct of the
--                                               net win, up to cap
-- Armed offers last 7 days (arm_until).
--
-- Picky's runner (server/casino_promos.py, LaunchAgent com.pickem.casino-promos) picks who
-- gets what in plain code, calls casino_promo_issue, then casino_promo_validate (which
-- redeems the offer and fires its game event inside a rolled-back subtransaction and checks
-- the money moved exactly), and only then DMs the player. casino_promo_canary() runs every
-- kind end to end on a throwaway player that never commits.

create table if not exists public.casino_promo_offers (
  id          bigserial primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  team_id     bigint,
  kind        text not null,
  mech        text not null check (mech in ('chips', 'reload_match', 'insurance', 'free_spins', 'win_boost')),
  params      jsonb not null default '{}'::jsonb,
  segment     text,
  why         text,
  pick        jsonb,
  source      text not null default 'promo' check (source in ('promo', 'test')),
  status      text not null default 'offered' check (status in ('offered', 'armed', 'used', 'expired', 'void')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  sent_at     timestamptz,
  send_status text,
  opened_at   timestamptz,
  redeemed_at timestamptz,
  arm_until   timestamptz,
  arm_mark    bigint,
  spins_left  integer,
  used_at     timestamptz,
  paid        bigint not null default 0,
  result      jsonb
);
create index if not exists casino_promo_offers_user_idx on public.casino_promo_offers (user_id, id desc);
create index if not exists casino_promo_offers_armed_idx on public.casino_promo_offers (user_id) where status = 'armed';
create index if not exists casino_promo_offers_sent_idx on public.casino_promo_offers (sent_at) where sent_at is not null;

create table if not exists public.casino_promo_cfg (
  id        boolean primary key default true check (id),
  killed    boolean not null default false,
  killed_at timestamptz,
  killed_by text
);
insert into public.casino_promo_cfg (id) values (true) on conflict do nothing;

create table if not exists public.casino_promo_paused (
  kind   text primary key,
  paused boolean not null default false,
  reason text,
  at     timestamptz not null default now(),
  by     text
);

create table if not exists public.casino_promo_optout (
  user_id uuid primary key references auth.users(id) on delete cascade,
  out     boolean not null default true,
  at      timestamptz not null default now(),
  via     text
);

create table if not exists public.casino_promo_canary_log (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  ok      boolean not null,
  results jsonb not null
);

alter table public.casino_promo_offers     enable row level security;
alter table public.casino_promo_cfg        enable row level security;
alter table public.casino_promo_paused     enable row level security;
alter table public.casino_promo_optout     enable row level security;
alter table public.casino_promo_canary_log enable row level security;
revoke all on public.casino_promo_offers     from public, anon, authenticated;
revoke all on public.casino_promo_cfg        from public, anon, authenticated;
revoke all on public.casino_promo_paused     from public, anon, authenticated;
revoke all on public.casino_promo_optout     from public, anon, authenticated;
revoke all on public.casino_promo_canary_log from public, anon, authenticated;
revoke all on sequence public.casino_promo_offers_id_seq     from public, anon, authenticated;
revoke all on sequence public.casino_promo_canary_log_id_seq from public, anon, authenticated;

-- The one place that says which kinds exist, their mechanic, the default params the
-- canary uses, and the bounds every issued offer must sit inside.
create or replace function public.casino_promo_kinds()
returns jsonb language sql immutable as $$
  select '{
    "free_chips":   {"mech": "chips",        "label": "Free chips",        "test": {"amount": 2500}},
    "comeback":     {"mech": "chips",        "label": "Comeback bonus",    "test": {"amount": 5000}},
    "streak":       {"mech": "chips",        "label": "Streak bonus",      "test": {"amount": 3000}},
    "reload_match": {"mech": "reload_match", "label": "Reload match",      "test": {"mult": 2, "cap": 1000}},
    "tier_push":    {"mech": "reload_match", "label": "Diamond push",      "test": {"mult": 3, "cap": 2000}},
    "insurance":    {"mech": "insurance",    "label": "Blackjack insurance","test": {"cap": 5000}},
    "free_spins":   {"mech": "free_spins",   "label": "Free spins",        "test": {"spins": 3, "bet": 500}},
    "vegas_teaser": {"mech": "win_boost",    "label": "Vegas boost",       "test": {"pct": 25, "cap": 10000}}
  }'::jsonb
$$;

create or replace function public.casino_promo_bounds_ok(p_mech text, p jsonb)
returns boolean language sql immutable as $$
  select case p_mech
    when 'chips' then (p->>'amount')::bigint between 100 and 25000
    when 'reload_match' then (p->>'mult')::int between 2 and 3 and (p->>'cap')::bigint between 100 and 5000
    when 'insurance' then (p->>'cap')::bigint between 100 and 10000
    when 'free_spins' then (p->>'spins')::int between 1 and 20 and (p->>'bet')::bigint between 10 and 1000
    when 'win_boost' then (p->>'pct')::int between 5 and 100 and (p->>'cap')::bigint between 100 and 25000
    else false end
$$;

create or replace function public.casino_promo_is_paused(p_kind text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select paused from public.casino_promo_paused where kind = p_kind), false)
$$;

create or replace function public.casino_promo_killed()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select killed from public.casino_promo_cfg where id), false)
$$;

-- What the page shows for one offer: a title, a line, and what to tap.
create or replace function public.casino_promo_view(o public.casino_promo_offers)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p jsonb := o.params; title text; line text;
begin
  case o.mech
    when 'chips' then
      title := to_char((p->>'amount')::bigint, 'FM999,999,999') || ' free Picky Bucks';
      line := case o.kind when 'comeback' then 'Picky missed taking your money. Welcome back.'
                          when 'streak' then 'You keep showing up. Picky noticed. Don''t make it weird.'
                          else 'On the house. Picky will win it back.' end;
    when 'reload_match' then
      title := 'Next reload pays ' || (p->>'mult') || 'x';
      line := 'Your next reload pays up to ' || to_char((p->>'cap')::bigint, 'FM999,999') || ' extra'
              || case when o.kind = 'tier_push' then '. Diamond is right there, loser.' else '.' end;
    when 'insurance' then
      title := 'Blackjack insurance';
      line := 'Your next losing blackjack hand comes back, up to ' || to_char((p->>'cap')::bigint, 'FM999,999') || '.';
    when 'free_spins' then
      title := (p->>'spins') || ' free spins';
      line := (p->>'spins') || ' slot spins at ' || to_char((p->>'bet')::bigint, 'FM999,999') || ' each, on Picky.';
    when 'win_boost' then
      title := 'Vegas boost: +' || (p->>'pct') || '% on your next win';
      line := 'Your next win at slots, video poker, blackjack or the races pays ' || (p->>'pct')
              || '% more, up to ' || to_char((p->>'cap')::bigint, 'FM999,999') || '. Vegas is calling.';
  end case;
  return jsonb_build_object('id', o.id, 'kind', o.kind, 'mech', o.mech, 'title', title, 'line', line,
    'status', o.status, 'expires_at', o.expires_at, 'arm_until', o.arm_until, 'spins_left', o.spins_left,
    'paid', o.paid, 'params', o.params, 'result', o.result);
end $$;

-- Offers and armed offers past their time stop counting. (An update, never a delete.)
create or replace function public.casino_promo_expire(p_uid uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  update public.casino_promo_offers set status = 'expired'
   where status = 'offered' and expires_at <= now() and (p_uid is null or user_id = p_uid);
  get diagnostics n = row_count;
  update public.casino_promo_offers set status = 'expired'
   where status = 'armed' and arm_until <= now() and (p_uid is null or user_id = p_uid);
  get diagnostics m = row_count;
  return n + m;
end $$;

-- Create one offer (Picky's runner, the canary, the tests). Internal.
create or replace function public.casino_promo_issue(p_uid uuid, p_kind text, p_params jsonb, p_segment text,
    p_why text, p_pick jsonb default null, p_hours integer default 72, p_source text default 'promo')
returns bigint language plpgsql security definer set search_path = public as $$
declare k jsonb := public.casino_promo_kinds()->p_kind; nid bigint; tid bigint;
begin
  if k is null then raise exception 'casino: unknown offer kind %', p_kind using errcode = 'P0001'; end if;
  if not public.casino_promo_bounds_ok(k->>'mech', p_params) then
    raise exception 'casino: offer params out of bounds' using errcode = 'P0001';
  end if;
  if p_hours is null or p_hours < 1 or p_hours > 336 then
    raise exception 'casino: offer expiry out of bounds' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.casino_wallets where user_id = p_uid) then
    raise exception 'casino: no wallet yet' using errcode = 'P0001';
  end if;
  select t.team_id into tid from public.teams t
   where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  insert into public.casino_promo_offers (user_id, team_id, kind, mech, params, segment, why, pick, source, expires_at)
  values (p_uid, tid, p_kind, k->>'mech', p_params, p_segment, p_why, p_pick, p_source, now() + make_interval(hours => p_hours))
  returning casino_promo_offers.id into nid;
  return nid;
end $$;

-- THE REDEEM. Internal core (the page reaches it through casino_offer_redeem below).
create or replace function public.casino_promo_redeem_core(p_uid uuid, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; b bigint; msg text;
begin
  select * into o from public.casino_promo_offers where id = p_id for update;
  if o.id is null or o.user_id is distinct from p_uid then
    raise exception 'casino: no such offer' using errcode = 'P0001';
  end if;
  if o.status in ('used', 'armed') then raise exception 'casino: offer already used' using errcode = 'P0001'; end if;
  if o.status = 'void' then raise exception 'casino: offer withdrawn' using errcode = 'P0001'; end if;
  if o.status = 'expired' or o.expires_at <= now() then
    raise exception 'casino: offer expired' using errcode = 'P0001';
  end if;
  select balance into b from public.casino_wallets where user_id = p_uid;
  if b is null then raise exception 'casino: no wallet yet' using errcode = 'P0001'; end if;
  if o.mech = 'chips' then
    b := public.casino_apply(p_uid, 'promo', (o.params->>'amount')::bigint,
           jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'free chips'));
    update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(),
           paid = (o.params->>'amount')::bigint
     where id = o.id returning * into o;
    msg := 'Done. ' || to_char(o.paid, 'FM999,999,999') || ' Picky Bucks are in your wallet.';
  else
    update public.casino_promo_offers set status = 'armed', redeemed_at = now(), arm_until = now() + interval '7 days',
           arm_mark = coalesce((select max(l.id) from public.casino_ledger l where l.user_id = p_uid), 0),
           spins_left = case when o.mech = 'free_spins' then (o.params->>'spins')::int end
     where id = o.id returning * into o;
    msg := case o.mech
      when 'free_spins' then 'Your free spins are loaded. Spin them right here.'
      when 'reload_match' then 'Armed. Your next reload pays ' || (o.params->>'mult') || 'x.'
      when 'insurance' then 'Armed. Your next losing blackjack hand comes back, up to ' || to_char((o.params->>'cap')::bigint, 'FM999,999') || '.'
      else 'Armed. Your next win pays +' || (o.params->>'pct') || '%.' end;
  end if;
  return jsonb_build_object('ok', true, 'balance', b, 'message', msg, 'offer', public.casino_promo_view(o));
end $$;

create or replace function public.casino_offer_redeem(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return public.casino_promo_redeem_core(u, p_id);
end $$;

-- FREE SPINS: each spin credits the bet as promo money and plays it through the real
-- slots resolver (so it pays, and gets any Diamond / room bonus, exactly like a paid spin).
create or replace function public.casino_promo_spin_resolve(p_uid uuid, p_id bigint, p_stops int[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; b0 bigint; r jsonb; bet bigint;
begin
  select * into o from public.casino_promo_offers where id = p_id for update;
  if o.id is null or o.user_id is distinct from p_uid or o.mech <> 'free_spins' then
    raise exception 'casino: no such offer' using errcode = 'P0001';
  end if;
  if o.status = 'offered' then raise exception 'casino: redeem it first' using errcode = 'P0001'; end if;
  if o.status <> 'armed' or coalesce(o.spins_left, 0) <= 0 then
    raise exception 'casino: no free spins left' using errcode = 'P0001';
  end if;
  if o.arm_until <= now() then raise exception 'casino: offer expired' using errcode = 'P0001'; end if;
  bet := (o.params->>'bet')::bigint;
  select balance into b0 from public.casino_wallets where user_id = p_uid;
  perform public.casino_apply(p_uid, 'promo', bet, jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'free spin'));
  r := public.casino_slots_resolve(p_uid, bet, p_stops);
  update public.casino_promo_offers
     set spins_left = spins_left - 1,
         paid = paid + ((r->>'balance')::bigint - b0),
         status = case when spins_left - 1 <= 0 then 'used' else status end,
         used_at = case when spins_left - 1 <= 0 then now() end
   where id = o.id returning * into o;
  return r || jsonb_build_object('spins_left', o.spins_left, 'offer', public.casino_promo_view(o), 'won', (r->>'balance')::bigint - b0);
end $$;

create or replace function public.casino_promo_spin(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; stops int[] := '{}'; r int;
begin
  u := public.casino_require_loser();
  for r in 0..2 loop
    stops := stops || floor(random() * array_length(public.casino_slots_strip(r), 1))::int;
  end loop;
  return public.casino_promo_spin_resolve(u, p_id, stops);
end $$;

-- RELOAD MATCH + WIN BOOST: fired by the ledger row the game itself writes.
create or replace function public.casino_promo_fire(p_row public.casino_ledger)
returns bigint language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; amt bigint := 0; net bigint;
begin
  if p_row.game = 'broke' and p_row.delta > 0 then
    select * into o from public.casino_promo_offers
     where user_id = p_row.user_id and status = 'armed' and mech = 'reload_match' and arm_until > now()
       and arm_mark < p_row.id
     order by id limit 1 for update;
    if o.id is null then return 0; end if;
    amt := least((o.params->>'cap')::bigint, p_row.delta * ((o.params->>'mult')::int - 1));
    if amt <= 0 then return 0; end if;
    perform public.casino_apply(p_row.user_id, 'promo', amt,
      jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'reload match', 'ledger', p_row.id));
    update public.casino_promo_offers set status = 'used', used_at = now(), paid = amt,
           result = jsonb_build_object('reload', p_row.delta, 'ledger', p_row.id) where id = o.id;
    return amt;
  end if;
  if p_row.game in ('slots', 'poker', 'blackjack', 'race') and p_row.delta > 0
     and not coalesce(p_row.note->>'refund' = 'true', false) then
    select * into o from public.casino_promo_offers
     where user_id = p_row.user_id and status = 'armed' and mech = 'win_boost' and arm_until > now()
       and arm_mark < p_row.id
     order by id limit 1 for update;
    if o.id is null then return 0; end if;
    net := public.casino_feed_net(p_row);
    if net is null or net <= 0 then return 0; end if;
    amt := greatest(1, least((o.params->>'cap')::bigint, floor(net * (o.params->>'pct')::int / 100.0)::bigint));
    perform public.casino_apply(p_row.user_id, 'promo', amt,
      jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'win boost', 'ledger', p_row.id));
    update public.casino_promo_offers set status = 'used', used_at = now(), paid = amt,
           result = jsonb_build_object('game', p_row.game, 'net', net, 'ledger', p_row.id) where id = o.id;
    return amt;
  end if;
  return 0;
end $$;

create or replace function public.casino_promo_ledger_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.game in ('broke', 'slots', 'poker', 'blackjack', 'race') and new.delta > 0
     and exists (select 1 from public.casino_promo_offers
                  where user_id = new.user_id and status = 'armed' and mech in ('reload_match', 'win_boost')) then
    begin
      perform public.casino_promo_fire(new);
    exception when others then
      raise warning 'casino promo fire failed: %', sqlerrm;   -- a promo hiccup never breaks a payout
    end;
  end if;
  return null;
end $$;

-- INSURANCE: the next settled blackjack hand (bet after the offer was armed) that lost
-- money is refunded, up to cap. A hand is settled once no seat of the player still has
-- money riding on it. Runs at the end of every transaction that settles a blackjack seat
-- (deferred trigger below), and from casino_offers() / the runner's sweep as a backstop.
create or replace function public.casino_promo_insure(p_uid uuid)
returns bigint language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; h record; net bigint; amt bigint; total bigint := 0;
begin
  for o in select * from public.casino_promo_offers
            where user_id = p_uid and status = 'armed' and mech = 'insurance' and arm_until > now()
            order by id for update loop
    for h in select l.note->>'table' as tbl, l.note->>'hand' as hand, min(l.id) as first_id
               from public.casino_ledger l
              where l.user_id = p_uid and l.game = 'blackjack' and l.id > o.arm_mark and l.note->>'kind' = 'bet'
              group by 1, 2 order by 3 loop
      continue when exists (select 1 from public.casino_seats s
                             where s.user_id = p_uid and s.game = 'blackjack' and s.table_id::text = h.tbl
                               and s.state->>'hand' = h.hand and s.riding > 0);
      continue when exists (select 1 from public.casino_promo_offers x
                             where x.user_id = p_uid and x.mech = 'insurance' and x.status = 'used'
                               and x.result->>'table' = h.tbl and x.result->>'hand' = h.hand);
      select sum(l.delta) into net from public.casino_ledger l
       where l.user_id = p_uid and l.game = 'blackjack' and l.note->>'table' = h.tbl and l.note->>'hand' = h.hand;
      continue when net is null or net >= 0;
      amt := least((o.params->>'cap')::bigint, -net);
      perform public.casino_apply(p_uid, 'promo', amt,
        jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'insurance refund', 'table', h.tbl, 'hand', h.hand));
      update public.casino_promo_offers set status = 'used', used_at = now(), paid = amt,
             result = jsonb_build_object('table', h.tbl, 'hand', h.hand, 'lost', -net) where id = o.id;
      total := total + amt;
      exit;
    end loop;
  end loop;
  return total;
end $$;

create or replace function public.casino_promo_seat_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.casino_promo_offers
              where user_id = new.user_id and status = 'armed' and mech = 'insurance') then
    begin
      perform public.casino_promo_insure(new.user_id);
    exception when others then
      raise warning 'casino promo insure failed: %', sqlerrm;
    end;
  end if;
  return null;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_promo_ledger') then
    create trigger casino_promo_ledger after insert on public.casino_ledger
      for each row execute function public.casino_promo_ledger_trg();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'casino_promo_seat') then
    create constraint trigger casino_promo_seat after update of riding on public.casino_seats
      deferrable initially deferred for each row
      when (new.game = 'blackjack' and new.riding < old.riding)
      execute function public.casino_promo_seat_trg();
  end if;
end $$;

-- Redeem an offer and make its game event happen, then check the money moved exactly.
-- NO ROLLBACK HERE: callers (validate, canary) run it inside a subtransaction they undo.
-- Returns {ok, why, expect, got}.
create or replace function public.casino_promo_exercise(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; u uuid; b0 bigint; b1 bigint; want bigint; r jsonb; p jsonb;
begin
  select * into o from public.casino_promo_offers where id = p_id;
  u := o.user_id; p := o.params;
  select balance into b0 from public.casino_wallets where user_id = u;
  r := public.casino_promo_redeem_core(u, p_id);
  select * into o from public.casino_promo_offers where id = p_id;
  if o.mech = 'chips' then
    want := (p->>'amount')::bigint;
    select balance into b1 from public.casino_wallets where user_id = u;
    if o.status <> 'used' or b1 - b0 <> want or o.paid <> want then
      return jsonb_build_object('ok', false, 'why', 'chips not credited exactly', 'expect', want, 'got', b1 - b0);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', b1 - b0);
  end if;
  if o.status <> 'armed' then
    return jsonb_build_object('ok', false, 'why', 'redeem did not arm it', 'got', o.status);
  end if;
  if o.mech = 'free_spins' then
    select balance into b0 from public.casino_wallets where user_id = u;
    r := public.casino_promo_spin_resolve(u, p_id, array[0, 0, 0]);
    select balance into b1 from public.casino_wallets where user_id = u;
    select * into o from public.casino_promo_offers where id = p_id;
    if o.spins_left <> (p->>'spins')::int - 1 or b1 - b0 <> (r->>'won')::bigint or b1 - b0 < 0
       or b1 - b0 < (r->>'payout')::bigint then
      return jsonb_build_object('ok', false, 'why', 'free spin did not pay out right', 'got', r);
    end if;
    return jsonb_build_object('ok', true, 'expect', 'spin free', 'got', b1 - b0);
  end if;
  -- Armed mechanics: make the game event happen through casino_apply, the call every game makes.
  if b0 < 1000 then perform public.casino_apply(u, 'test', 1000 - b0, '{"what": "promo exercise float"}'); end if;
  if o.mech = 'reload_match' then
    want := least((p->>'cap')::bigint, 1000 * ((p->>'mult')::int - 1));
    select balance into b0 from public.casino_wallets where user_id = u;
    perform public.casino_apply(u, 'broke', 1000, '{"what": "promo exercise reload"}');
    select balance into b1 from public.casino_wallets where user_id = u;
    select * into o from public.casino_promo_offers where id = p_id;
    if o.status <> 'used' or o.paid <> want or b1 - b0 <> 1000 + want then
      return jsonb_build_object('ok', false, 'why', 'reload match did not pay exactly', 'expect', want, 'got', b1 - b0 - 1000);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', b1 - b0 - 1000);
  end if;
  if o.mech = 'insurance' then
    want := least((p->>'cap')::bigint, 500);
    perform public.casino_apply(u, 'blackjack', -500, '{"table": "-1", "hand": "1", "kind": "bet", "what": "promo exercise"}');
    select balance into b0 from public.casino_wallets where user_id = u;
    perform public.casino_promo_insure(u);
    select balance into b1 from public.casino_wallets where user_id = u;
    select * into o from public.casino_promo_offers where id = p_id;
    if o.status <> 'used' or o.paid <> want or b1 - b0 <> want then
      return jsonb_build_object('ok', false, 'why', 'insurance did not refund exactly', 'expect', want, 'got', b1 - b0);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', b1 - b0);
  end if;
  if o.mech = 'win_boost' then
    select balance into b0 from public.casino_wallets where user_id = u;
    perform public.casino_take_bet(u, 'slots', 100, '{"bet": 100, "what": "promo exercise"}');
    perform public.casino_apply(u, 'slots', 1000, '{"bet": 100, "what": "promo exercise"}');
    select balance into b1 from public.casino_wallets where user_id = u;
    -- the win row's net (Diamond / room bonus included) is what the boost is a share of
    select public.casino_feed_net(l) into want from public.casino_ledger l
     where l.user_id = u and l.game = 'slots' and l.delta > 0 order by l.id desc limit 1;
    want := greatest(1, least((p->>'cap')::bigint, floor(want * (p->>'pct')::int / 100.0)::bigint));
    select * into o from public.casino_promo_offers where id = p_id;
    if o.status <> 'used' or o.paid <> want
       or b1 - b0 <> (select sum(l.delta) from public.casino_ledger l where l.user_id = u and l.id > o.arm_mark
                        and (l.game = 'slots' or (l.game = 'promo' and l.note->>'offer' = o.id::text))) then
      return jsonb_build_object('ok', false, 'why', 'win boost did not pay exactly', 'expect', want, 'got', o.paid);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', o.paid);
  end if;
  return jsonb_build_object('ok', false, 'why', 'unknown mechanic');
end $$;

-- THE PRE-SEND CHECK. Is this offer live, inside its bounds, for a member, of a kind that
-- isn't paused, and does redeeming it (and its game event) move exactly the right money?
-- The redeem runs for real inside a subtransaction that is then rolled back, so nothing
-- sticks. Internal (the runner calls it with the service key).
-- p_canary: the canary's throwaway player isn't a league member, and a kind the canary
-- paused must still be tested (so it can be un-paused once it works again).
create or replace function public.casino_promo_validate(p_id bigint, p_canary boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; res jsonb;
begin
  select * into o from public.casino_promo_offers where id = p_id;
  if o.id is null then return jsonb_build_object('ok', false, 'why', 'no such offer'); end if;
  if o.status <> 'offered' then return jsonb_build_object('ok', false, 'why', 'status ' || o.status); end if;
  if o.expires_at <= now() + interval '2 hours' then return jsonb_build_object('ok', false, 'why', 'expires too soon'); end if;
  if not public.casino_promo_bounds_ok(o.mech, o.params) then return jsonb_build_object('ok', false, 'why', 'params out of bounds'); end if;
  if not p_canary and public.casino_promo_is_paused(o.kind) then return jsonb_build_object('ok', false, 'why', 'kind paused'); end if;
  if not exists (select 1 from public.casino_wallets where user_id = o.user_id) then
    return jsonb_build_object('ok', false, 'why', 'no wallet');
  end if;
  if not p_canary and not public.casino_allowed(public.casino_standing(o.user_id)) then
    return jsonb_build_object('ok', false, 'why', 'not a member');
  end if;
  begin
    res := public.casino_promo_exercise(p_id);
    raise exception using errcode = 'P0099', message = 'promo validate rollback';
  exception
    when sqlstate 'P0099' then null;
    when others then res := jsonb_build_object('ok', false, 'why', 'redeem failed: ' || sqlerrm);
  end;
  return res;
end $$;

-- Dry run for the runner: issue + validate, all rolled back. Nothing is written.
create or replace function public.casino_promo_preview(p_uid uuid, p_kind text, p_params jsonb, p_segment text,
    p_why text, p_pick jsonb default null, p_hours integer default 72)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  begin
    res := public.casino_promo_validate(public.casino_promo_issue(p_uid, p_kind, p_params, p_segment, p_why, p_pick, p_hours));
    raise exception using errcode = 'P0099', message = 'promo preview rollback';
  exception
    when sqlstate 'P0099' then null;
    when others then res := jsonb_build_object('ok', false, 'why', sqlerrm);
  end;
  return res;
end $$;

-- After the DM is queued (or wasn't): how it went. 'void' takes back an offer that never went out; a DM the
-- watcher couldn't deliver ('expired' / 'failed') voids the offer too and un-counts it as sent.
create or replace function public.casino_promo_mark_sent(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status = 'void' then
    update public.casino_promo_offers set status = 'void', send_status = coalesce(send_status, 'not sent')
     where id = p_id and status = 'offered';
  elsif p_status in ('queued', 'delivered') then
    update public.casino_promo_offers set send_status = p_status, sent_at = coalesce(sent_at, now()) where id = p_id;
  elsif p_status in ('expired', 'failed') then
    update public.casino_promo_offers set send_status = p_status, sent_at = null,
           status = case when status = 'offered' then 'void' else status end
     where id = p_id;
  else
    raise exception 'casino: unknown send status' using errcode = 'P0001';
  end if;
end $$;

-- THE DAILY CANARY. Every kind, end to end, on a throwaway player who only exists inside
-- a subtransaction that is rolled back: issue, validate, redeem through the real core,
-- check the exact credit and game event, second redeem refused, someone else refused,
-- an expired one refused. One row per run in casino_promo_canary_log.
create or replace function public.casino_promo_canary()
returns jsonb language plpgsql security definer set search_path = public as $$
declare k text; spec jsonb; u uuid; o1 bigint; o2 bigint; v jsonb; res jsonb := '{}'::jsonb; one jsonb; e text; all_ok boolean := true;
begin
  for k, spec in select * from jsonb_each(public.casino_promo_kinds()) loop
    one := null;
    begin
      u := gen_random_uuid();
      insert into auth.users (id, email) values (u, 'promo-canary-' || left(u::text, 8) || '@picky.invalid');
      insert into public.casino_wallets (user_id, balance) values (u, 5000);
      o1 := public.casino_promo_issue(u, k, spec->'test', 'canary', 'daily canary', null, 72, 'test');
      v := public.casino_promo_validate(o1, true);
      if not coalesce((v->>'ok')::boolean, false) then
        one := jsonb_build_object('ok', false, 'why', 'validate: ' || coalesce(v->>'why', '?'));
      else
        v := public.casino_promo_exercise(o1);
        if not coalesce((v->>'ok')::boolean, false) then
          one := jsonb_build_object('ok', false, 'why', 'redeem: ' || coalesce(v->>'why', '?'));
        end if;
      end if;
      if one is null then
        e := null;
        begin perform public.casino_promo_redeem_core(u, o1); exception when others then e := sqlerrm; end;
        if coalesce(e, '') not like '%already used%' then one := jsonb_build_object('ok', false, 'why', 'second redeem not refused: ' || coalesce(e, 'it paid')); end if;
      end if;
      if one is null then
        o2 := public.casino_promo_issue(u, k, spec->'test', 'canary', 'daily canary', null, 1, 'test');
        e := null;
        begin perform public.casino_promo_redeem_core(gen_random_uuid(), o2); exception when others then e := sqlerrm; end;
        if coalesce(e, '') not like '%no such offer%' then one := jsonb_build_object('ok', false, 'why', 'someone else could redeem it'); end if;
      end if;
      if one is null then
        update public.casino_promo_offers set expires_at = now() - interval '1 second' where casino_promo_offers.id = o2;
        e := null;
        begin perform public.casino_promo_redeem_core(u, o2); exception when others then e := sqlerrm; end;
        if coalesce(e, '') not like '%expired%' then one := jsonb_build_object('ok', false, 'why', 'expired offer not refused: ' || coalesce(e, 'it paid')); end if;
      end if;
      one := coalesce(one, jsonb_build_object('ok', true, 'got', v->'got'));
      raise exception using errcode = 'P0099', message = 'promo canary rollback';
    exception
      when sqlstate 'P0099' then null;
      when others then one := jsonb_build_object('ok', false, 'why', 'error: ' || sqlerrm);
    end;
    all_ok := all_ok and coalesce((one->>'ok')::boolean, false);
    res := res || jsonb_build_object(k, one);
  end loop;
  insert into public.casino_promo_canary_log (ok, results) values (all_ok, res);
  return jsonb_build_object('ok', all_ok, 'kinds', res);
end $$;

-- Pause / unpause one kind (the runner after a failed canary; the commissioner).
create or replace function public.casino_promo_set_pause(p_kind text, p_paused boolean, p_reason text, p_by text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.casino_promo_kinds()->p_kind is null then raise exception 'casino: unknown offer kind' using errcode = 'P0001'; end if;
  insert into public.casino_promo_paused (kind, paused, reason, at, by) values (p_kind, p_paused, p_reason, now(), p_by)
  on conflict (kind) do update set paused = excluded.paused, reason = excluded.reason, at = now(), by = excluded.by;
end $$;

-- Opt-outs. Picky's "stop promos" DM goes by team name (the runner's key); the page by session.
create or replace function public.casino_promo_set_optout(p_uid uuid, p_out boolean, p_via text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.casino_promo_optout (user_id, out, at, via) values (p_uid, p_out, now(), p_via)
  on conflict (user_id) do update set out = excluded.out, at = now(), via = excluded.via;
end $$;

create or replace function public.casino_promo_optout_team(p_team text, p_out boolean, p_via text default 'picky dm')
returns boolean language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  select t.user_id into u from public.teams t where t.team_name = p_team and t.user_id is not null
   and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  if u is null then return false; end if;
  perform public.casino_promo_set_optout(u, p_out, p_via);
  return true;
end $$;

create or replace function public.casino_offer_optout(p_out boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  perform public.casino_promo_set_optout(u, p_out, 'page');
  return jsonb_build_object('opted_out', p_out);
end $$;

-- The page's Offers inbox: live offers, armed ones, and what paid in the last 3 days.
create or replace function public.casino_offers()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  perform public.casino_promo_expire(u);
  begin
    perform public.casino_promo_insure(u);
  exception when others then raise warning 'casino promo insure failed: %', sqlerrm;
  end;
  return jsonb_build_object(
    'offers', coalesce((select jsonb_agg(public.casino_promo_view(o) order by o.id desc)
                          from public.casino_promo_offers o
                         where o.user_id = u and o.source = 'promo'
                           and (o.status in ('offered', 'armed')
                                or (o.status = 'used' and o.used_at > now() - interval '3 days'))), '[]'::jsonb),
    'opted_out', coalesce((select out from public.casino_promo_optout where user_id = u), false),
    'commissioner', public.casino_standing(u) = 'commissioner');
end $$;

-- The DM's deep link opened the page on this offer.
create or replace function public.casino_offer_open(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  update public.casino_promo_offers set opened_at = coalesce(opened_at, now()) where id = p_id and user_id = u;
end $$;

-- What the runner targets on: one row per wallet. Internal (service key).
create or replace function public.casino_promo_stats()
returns jsonb language sql stable security definer set search_path = public as $$
  with plays as (
    select l.user_id, l.game, l.created_at from public.casino_ledger l
     where l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race') and l.delta < 0
       and l.created_at > now() - interval '30 days')
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', w.user_id, 'team_id', t.team_id, 'team', t.team_name,
    'balance', w.balance, 'total', public.casino_total(w.user_id), 'broke_grants', w.broke_grants,
    'tier', public.casino_tier(w.user_id)->>'key',
    'vip', coalesce((select v.status from public.casino_vip v where v.user_id = w.user_id), 'none'),
    'vip_at', (public.casino_vip_cfg()->>'at')::bigint,
    'allowed', public.casino_allowed(public.casino_standing(w.user_id)),
    'wallet_at', w.created_at,
    'last_play', (select max(l.created_at) from public.casino_ledger l where l.user_id = w.user_id
                    and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')),
    'plays_30d', coalesce((select jsonb_object_agg(g, n) from (select p.game g, count(*) n from plays p
                             where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'plays_7d', (select count(*) from plays p where p.user_id = w.user_id and p.created_at > now() - interval '7 days'),
    'days_14', coalesce((select jsonb_agg(d order by d desc) from (select distinct (p.created_at at time zone 'America/Chicago')::date d
                          from plays p where p.user_id = w.user_id and p.created_at > now() - interval '14 days') x), '[]'::jsonb),
    'hours', coalesce((select jsonb_object_agg(h, n) from (select extract(hour from p.created_at at time zone 'America/Chicago')::int h, count(*) n
                         from plays p where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'optout', coalesce((select o.out from public.casino_promo_optout o where o.user_id = w.user_id), false),
    'promos_7d', (select count(*) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo'
                    and o.sent_at > now() - interval '7 days'),
    'last_promo', (select max(o.sent_at) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo'),
    'open_offer', exists (select 1 from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo'
                    and ((o.status = 'offered' and o.expires_at > now() and o.sent_at is not null)
                         or (o.status = 'armed' and o.arm_until > now())))
  )), '[]'::jsonb)
  from public.casino_wallets w
  left join lateral (select t.team_id, t.team_name from public.teams t
                      where t.user_id = w.user_id and not coalesce(t.is_exhibition, false)
                      order by t.team_id limit 1) t on true
$$;

-- Sent offers and how they did: redeemed, and did the player play within 72 h of the DM.
create or replace function public.casino_promo_outcomes()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'kind', o.kind, 'segment', o.segment, 'sent_at', o.sent_at,
    'redeemed', o.redeemed_at is not null, 'closed', o.sent_at < now() - interval '72 hours',
    'returned', exists (select 1 from public.casino_ledger l where l.user_id = o.user_id
                          and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')
                          and l.created_at > o.sent_at and l.created_at <= o.sent_at + interval '72 hours'))
    order by o.id), '[]'::jsonb)
  from public.casino_promo_offers o
  where o.source = 'promo' and o.sent_at is not null
$$;

-- The runner's housekeeping: expire, settle insurance for everyone armed.
create or replace function public.casino_promo_sweep()
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; u uuid; paid bigint := 0;
begin
  n := public.casino_promo_expire(null);
  for u in select distinct user_id from public.casino_promo_offers where status = 'armed' and mech = 'insurance' loop
    begin
      paid := paid + public.casino_promo_insure(u);
    exception when others then raise warning 'casino promo insure failed: %', sqlerrm;
    end;
  end loop;
  return jsonb_build_object('expired', n, 'insurance_paid', paid, 'killed', public.casino_promo_killed(),
    'paused', coalesce((select jsonb_agg(kind) from public.casino_promo_paused where paused), '[]'::jsonb));
end $$;

-- COMMISSIONER PROMO DASHBOARD.
create or replace function public.casino_promo_dash()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if public.casino_standing(u) <> 'commissioner' then
    raise exception 'casino: commissioner only' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'killed', public.casino_promo_killed(),
    'kinds', (select jsonb_agg(jsonb_build_object('kind', k.key, 'label', k.value->>'label', 'mech', k.value->>'mech',
               'paused', public.casino_promo_is_paused(k.key),
               'reason', (select p.reason from public.casino_promo_paused p where p.kind = k.key and p.paused)) order by k.key)
              from jsonb_each(public.casino_promo_kinds()) k),
    'by_kind', coalesce((select jsonb_agg(x order by x->>'key') from (
       select jsonb_build_object('key', o.kind, 'sent', count(*), 'opened', count(o.opened_at), 'redeemed', count(o.redeemed_at),
              'paid', coalesce(sum(o.paid), 0),
              'closed', count(*) filter (where o.sent_at < now() - interval '72 hours'),
              'returned', count(*) filter (where o.sent_at < now() - interval '72 hours' and exists (
                 select 1 from public.casino_ledger l where l.user_id = o.user_id
                    and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')
                    and l.created_at > o.sent_at and l.created_at <= o.sent_at + interval '72 hours'))) x
         from public.casino_promo_offers o where o.source = 'promo' and o.sent_at is not null group by o.kind) s), '[]'::jsonb),
    'by_segment', coalesce((select jsonb_agg(x order by x->>'key') from (
       select jsonb_build_object('key', coalesce(o.segment, '?'), 'sent', count(*), 'redeemed', count(o.redeemed_at),
              'paid', coalesce(sum(o.paid), 0),
              'closed', count(*) filter (where o.sent_at < now() - interval '72 hours'),
              'returned', count(*) filter (where o.sent_at < now() - interval '72 hours' and exists (
                 select 1 from public.casino_ledger l where l.user_id = o.user_id
                    and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')
                    and l.created_at > o.sent_at and l.created_at <= o.sent_at + interval '72 hours'))) x
         from public.casino_promo_offers o where o.source = 'promo' and o.sent_at is not null group by o.segment) s), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'at', o.sent_at, 'team', public.casino_name(o.user_id),
               'kind', o.kind, 'segment', o.segment, 'why', o.why, 'status', o.status, 'paid', o.paid) order by o.id desc)
              from (select * from public.casino_promo_offers where source = 'promo' and sent_at is not null
                     order by id desc limit 25) o), '[]'::jsonb),
    'optouts', (select count(*) from public.casino_promo_optout where out),
    'canary', (select jsonb_build_object('at', c.at, 'ok', c.ok, 'results', c.results)
                 from public.casino_promo_canary_log c order by c.id desc limit 1));
end $$;

create or replace function public.casino_promo_admin(p_action text, p_kind text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if public.casino_standing(u) <> 'commissioner' then
    raise exception 'casino: commissioner only' using errcode = 'P0001';
  end if;
  if p_action in ('kill', 'unkill') then
    update public.casino_promo_cfg set killed = (p_action = 'kill'), killed_at = now(), killed_by = 'commissioner' where id;
  elsif p_action in ('pause', 'unpause') then
    perform public.casino_promo_set_pause(p_kind, p_action = 'pause', 'commissioner', 'commissioner');
  else
    raise exception 'casino: unknown action' using errcode = 'P0001';
  end if;
  return public.casino_promo_dash();
end $$;

-- Grants: internals for the service role only; the page gets the redeem, spin, inbox,
-- open, opt-out and (commissioner-checked) dashboard RPCs.
revoke execute on function public.casino_promo_kinds() from public, anon, authenticated;
revoke execute on function public.casino_promo_bounds_ok(text, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_promo_is_paused(text) from public, anon, authenticated;
revoke execute on function public.casino_promo_killed() from public, anon, authenticated;
revoke execute on function public.casino_promo_view(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_expire(uuid) from public, anon, authenticated;
revoke execute on function public.casino_promo_issue(uuid, text, jsonb, text, text, jsonb, integer, text) from public, anon, authenticated;
revoke execute on function public.casino_promo_redeem_core(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_promo_spin_resolve(uuid, bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_promo_fire(public.casino_ledger) from public, anon, authenticated;
revoke execute on function public.casino_promo_ledger_trg() from public, anon, authenticated;
revoke execute on function public.casino_promo_insure(uuid) from public, anon, authenticated;
revoke execute on function public.casino_promo_seat_trg() from public, anon, authenticated;
revoke execute on function public.casino_promo_exercise(bigint) from public, anon, authenticated;
revoke execute on function public.casino_promo_validate(bigint, boolean) from public, anon, authenticated;
revoke execute on function public.casino_promo_preview(uuid, text, jsonb, text, text, jsonb, integer) from public, anon, authenticated;
revoke execute on function public.casino_promo_mark_sent(bigint, text) from public, anon, authenticated;
revoke execute on function public.casino_promo_canary() from public, anon, authenticated;
revoke execute on function public.casino_promo_set_pause(text, boolean, text, text) from public, anon, authenticated;
revoke execute on function public.casino_promo_set_optout(uuid, boolean, text) from public, anon, authenticated;
revoke execute on function public.casino_promo_optout_team(text, boolean, text) from public, anon, authenticated;
revoke execute on function public.casino_promo_stats() from public, anon, authenticated;
revoke execute on function public.casino_promo_outcomes() from public, anon, authenticated;
revoke execute on function public.casino_promo_sweep() from public, anon, authenticated;
revoke execute on function public.casino_offer_redeem(bigint) from public, anon;
revoke execute on function public.casino_promo_spin(bigint) from public, anon;
revoke execute on function public.casino_offers() from public, anon;
revoke execute on function public.casino_offer_open(bigint) from public, anon;
revoke execute on function public.casino_offer_optout(boolean) from public, anon;
revoke execute on function public.casino_promo_dash() from public, anon;
revoke execute on function public.casino_promo_admin(text, text) from public, anon;
grant execute on function public.casino_offer_redeem(bigint) to authenticated;
grant execute on function public.casino_promo_spin(bigint) to authenticated;
grant execute on function public.casino_offers() to authenticated;
grant execute on function public.casino_offer_open(bigint) to authenticated;
grant execute on function public.casino_offer_optout(boolean) to authenticated;
grant execute on function public.casino_promo_dash() to authenticated;
grant execute on function public.casino_promo_admin(text, text) to authenticated;
