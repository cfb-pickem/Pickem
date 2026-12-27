-- The Members' Lounge: two games for people who bought a piece of merch (Charlie, 2026-12-26). docs/casino.md, "The Members' Lounge".
-- Additive only. It starts HIDDEN: nobody sees it, nobody can call its games, no price exists anywhere. tools/casino/lounge.sh open.
--
-- THE DROP (ledger game 'plinko'): a ball falls through 12 rows of pegs, left or right at each one, and lands in one of 13 slots.
-- MOONSHOT (ledger game 'rocket'): a rocket climbs, the multiplier with it, and it blows up at a height drawn before liftoff.
--   Cash out first. Everything is this server's clock: a cash out pays the height at the moment it ARRIVES, and arrives too
--   late if the rocket is gone. The height it blows up at never leaves the server while it flies.
-- Both give back 96.0% in the long run, whatever you choose. No Diamond, room, bowl or promo bonus applies (those go by lists of
-- games these aren't on), so the odds on the screen are everybody's odds, and no better than the free tables'.
-- A pass opens the door and nothing else: no Picky Bucks, no odds, nothing toward the crown.

create table if not exists public.casino_lounge_cfg (
  id       boolean primary key default true check (id),
  open     boolean not null default false,      -- false: hidden from everybody but preview passes
  plinko   boolean not null default true,
  rocket   boolean not null default true,
  store    boolean not null default false,      -- Picky's Store (store.html): false, and no page, link or price exists
  shop_id  text,                                -- the store's own id for the shop: an order from any other is ignored
  heard_at timestamptz);                        -- the last message that was really our shop's
-- What's for sale, as the shop itself has it (tools/casino/store.mjs writes it from the shop's answers).
create table if not exists public.casino_store_items (
  id    text primary key,
  sort  int not null default 0,
  name  text not null,
  blurb text not null,
  price text not null,
  url   text not null check (url ~ '^https://[^"<> ]+$'),
  img   text not null check (img ~ '^https://[^"<> ]+$'));
insert into public.casino_lounge_cfg (id) values (true) on conflict (id) do nothing;

create table if not exists public.casino_merch_orders (
  id         bigserial primary key,
  store      text not null,
  ref        text not null,                     -- the store's own order id
  codes      text[] not null,                   -- every number the store has for it: one, with the buyer's email, is the one-time code
  email_sum  text,                              -- sha256 of the buyer's email, never the address
  status     text not null check (status in ('paid', 'refunded', 'cancelled')),
  user_id    uuid references auth.users(id) on delete set null,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store, ref));

create table if not exists public.casino_lounge_passes (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('order', 'gift', 'preview')),   -- preview: also while it's hidden
  order_id   bigint unique,                     -- one order, one pass, once
  created_at timestamptz not null default now(),
  ended_at   timestamptz,
  ended_why  text);
create index if not exists casino_lounge_passes_user on public.casino_lounge_passes (user_id);
create table if not exists public.casino_lounge_tries (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade, at timestamptz not null default now());
create index if not exists casino_lounge_tries_user on public.casino_lounge_tries (user_id, at);
do $$ declare t text; begin
  foreach t in array array['casino_lounge_cfg', 'casino_store_items', 'casino_merch_orders', 'casino_lounge_passes', 'casino_lounge_tries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- the door
create or replace function public.casino_lounge_open() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select open from casino_lounge_cfg where id), false)
$$;
create or replace function public.casino_lounge_pass(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_lounge_passes p where p.user_id = p_uid and p.ended_at is null and (p.kind = 'preview' or casino_lounge_open()))
$$;
-- What the page may know (casino_enter, casino_status). Null while it's hidden: then the page has nothing to show, and doesn't.
create or replace function public.casino_lounge_view(p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select case when casino_lounge_pass(p_uid) then jsonb_build_object('in', true, 'plinko', c.plinko, 'rocket', c.rocket, 'preview', not c.open)
              when c.open then jsonb_build_object('in', false, 'store', c.store) end
    from casino_lounge_cfg c where c.id
$$;
-- Picky's Store, for a league member. Null while it's off: the page then has nothing to show. A preview pass sees it early.
create or replace function public.casino_store_on(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_store_items) and (coalesce((select store from casino_lounge_cfg where id), false)
    or exists (select 1 from casino_lounge_passes where user_id = p_uid and kind = 'preview' and ended_at is null))
$$;
create or replace function public.casino_store() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('preview', not c.store, 'lounge', c.open or not c.store,
      'items', (select jsonb_agg(to_jsonb(i) - 'sort' order by i.sort, i.id) from casino_store_items i))
    from casino_lounge_cfg c where c.id and casino_allowed(casino_standing(auth.uid())) and casino_store_on(auth.uid())
$$;
create or replace function public.casino_lounge_check(p_uid uuid, p_game text) returns void language plpgsql stable security definer set search_path = public as $$
declare v jsonb := casino_lounge_view(p_uid);
begin
  if v is null then raise exception 'casino: no such game' using errcode = 'P0001'; end if;
  if not (v->>'in')::boolean then raise exception 'casino: That one is for the Members'' Lounge.' using errcode = 'P0001'; end if;
  if not (v->>p_game)::boolean then raise exception 'casino: % is closed for now.', case p_game when 'rocket' then 'Moonshot' else 'The Drop' end using errcode = 'P0001'; end if;
end $$;

-- ---------------------------------------------------------------- The Drop
-- What each slot pays, in hundredths of the ball's bet, from the middle out: slot 6 first, slots 0 and 12 last.
-- The ball's chance of slot k is (12 choose k) in 4,096. Mirrors js/casino/dropLogic.js.
create or replace function public.casino_plinko_pays(p_risk text) returns int[] language sql immutable as $$
  select case p_risk when 'low' then array[55, 90, 110, 130, 180, 350, 800]
    when 'medium' then array[30, 65, 110, 180, 350, 900, 3300]
    when 'high' then array[20, 20, 60, 220, 900, 2000, 10000] end
$$;
-- Internal: settle balls whose paths are given (12 bits each: 1 = right). Tests pass their own.
create or replace function public.casino_plinko_resolve(p_uid uuid, p_bet bigint, p_risk text, p_paths int[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pays int[] := casino_plinko_pays(p_risk); n int := cardinality(p_paths); total bigint; x bigint := 0; pay bigint; bal bigint; p int; s int; balls jsonb := '[]';
begin
  if pays is null then raise exception 'casino: pick a risk' using errcode = 'P0001'; end if;
  if p_bet is null or p_bet < 1 or p_bet > 1000000000000 then raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001'; end if;
  if n is null or n < 1 or n > 10 then raise exception 'casino: 1 to 10 balls at a time' using errcode = 'P0001'; end if;
  total := p_bet * n;
  foreach p in array p_paths loop
    if p is null or p < 0 or p > 4095 then raise exception 'casino: bad path' using errcode = 'P0001'; end if;
    s := length(replace(p::bit(12)::text, '0', ''));
    x := x + pays[abs(s - 6) + 1];
    balls := balls || jsonb_build_array(jsonb_build_object('path', p, 'slot', s, 'x', pays[abs(s - 6) + 1]));
  end loop;
  pay := p_bet * x / 100;                       -- whole chips: the fraction of one on the whole drop stays with the house
  bal := casino_take_bet(p_uid, 'plinko', total, jsonb_build_object('bet', total, 'what', 'drop'));
  if pay > 0 then bal := casino_apply(p_uid, 'plinko', pay, jsonb_build_object('bet', total, 'risk', p_risk, 'balls', n)); end if;
  perform casino_result_log(p_uid, 'plinko', p_risk, total, pay, jsonb_build_object('balls', n, 'x', (select jsonb_agg(b->'x') from jsonb_array_elements(balls) b)));
  return jsonb_build_object('balls', balls, 'risk', p_risk, 'total', total, 'payout', pay, 'balance', bal);
end $$;
create or replace function public.casino_plinko_bet(p_bet bigint, p_balls int, p_risk text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid; r jsonb;
begin
  u := casino_require_loser();
  perform casino_lounge_check(u, 'plinko');
  if p_balls is null or p_balls < 1 or p_balls > 10 then raise exception 'casino: 1 to 10 balls at a time' using errcode = 'P0001'; end if;
  r := casino_plinko_resolve(u, p_bet, p_risk, array(select casino_rand_int(4096) from generate_series(1, p_balls)));
  return r || jsonb_build_object('history', casino_history_rows(u, 'plinko'));
end $$;

-- ---------------------------------------------------------------- Moonshot
-- Heights are hundredths (235 = 2.35x). The chance of getting to x is 96 in x (0.96 / 2 = 48% for 2.00x), so any cash out, early,
-- late, by hand or automatic, gives back 96% on average. The moon is 100x: it lands there and pays by itself.
create or replace function public.casino_rocket_crash(p_draw int) returns int language sql immutable as $$   -- p_draw: 0 to 9,999,999
  select least(10000, greatest(100, 960000000 / (p_draw + 1)))
$$;
-- the climb: 1.00x at liftoff, 2x after 6.3 s, 10x after 20.9 s, the moon after 41.9 s
create or replace function public.casino_rocket_secs(p_x int) returns double precision language sql immutable as $$ select ln(p_x / 100.0::double precision) / 0.11 $$;
create or replace function public.casino_rocket_height(p_secs double precision) returns int language sql immutable as $$
  select least(10000, floor(100 * exp(0.11 * least(60, greatest(0, p_secs))) + 1e-7))::int
$$;
-- What the player may see. crash only once it's over.
create or replace function public.casino_rocket_view(r public.casino_rounds) returns jsonb language sql volatile security definer set search_path = public as $$
  select jsonb_build_object('round', r.id, 'bet', r.bet, 'auto', r.state->'auto', 'flying', r.status = 'open',
      'balance', (select balance from casino_wallets where user_id = r.user_id))
    || case when r.status = 'open' then jsonb_build_object('lift_ms', round(extract(epoch from (r.state->>'lift')::timestamptz - clock_timestamp()) * 1000))
       else jsonb_build_object('at', r.state->'at', 'crash', r.state->'crash', 'how', r.state->'how', 'payout', r.payout) end
$$;
-- Internal: bring a round up to p_t, an instant on this server's clock. p_cash: the player asked to get out at that instant.
-- The caller holds the row.
create or replace function public.casino_rocket_settle(r public.casino_rounds, p_t timestamptz, p_cash boolean default false) returns public.casino_rounds
language plpgsql security definer set search_path = public as $$
declare lift timestamptz := (r.state->>'lift')::timestamptz; crash int := (r.state->>'crash')::int; auto int := (r.state->>'auto')::int;
  secs double precision := extract(epoch from p_t - lift); how text; x int; was text := r.state->>'how'; pay bigint;
begin
  -- a cash out that arrived in time but got the row after somebody's look had called it: the clock decides, once
  if r.status <> 'open' and not (p_cash and was = 'bust') then return r; end if;
  if auto <= crash and secs >= casino_rocket_secs(auto) then how := 'auto'; x := auto;
  elsif crash = 10000 and secs >= casino_rocket_secs(10000) then how := 'moon'; x := 10000;
  elsif secs >= casino_rocket_secs(crash + 1) then how := 'bust';
  elsif p_cash and casino_rocket_height(secs) > 100 then how := 'cash'; x := least(casino_rocket_height(secs), crash);
  else return r; end if;
  if how = was then return r; end if;
  pay := coalesce(r.bet / 100 * x + r.bet % 100 * x / 100, 0);   -- whole chips
  update casino_rounds set status = 'done', payout = pay, updated_at = now(), state = r.state || jsonb_build_object('how', how, 'at', x) where id = r.id returning * into r;
  if pay > 0 then perform casino_apply(r.user_id, 'rocket', pay, jsonb_build_object('bet', r.bet, 'round_id', r.id, 'x', x)); end if;
  if was is null then
    perform casino_result_log(r.user_id, 'rocket', how, r.bet, pay, jsonb_build_object('round', r.id, 'at', x, 'crash', crash));
  else
    update casino_results set kind = how, payout = pay, summary = summary || jsonb_build_object('at', x) where user_id = r.user_id and game = 'rocket' and summary->>'round' = r.id::text;
  end if;
  return r;
end $$;
-- Internal: light it. Tests pass the draw.
create or replace function public.casino_rocket_start(p_uid uuid, p_bet bigint, p_auto int, p_draw int) returns public.casino_rounds
language plpgsql security definer set search_path = public as $$
declare r casino_rounds;
begin
  if p_auto is not null and (p_auto < 101 or p_auto > 10000) then raise exception 'casino: cash out anywhere from 1.01x to 100x' using errcode = 'P0001'; end if;
  select * into r from casino_rounds where user_id = p_uid and game = 'rocket' and status = 'open' for update;
  if r.id is not null then
    r := casino_rocket_settle(r, clock_timestamp());
    if r.status = 'open' then raise exception 'casino: your rocket is still up' using errcode = 'P0001'; end if;
  end if;
  perform casino_take_bet(p_uid, 'rocket', p_bet, jsonb_build_object('bet', p_bet, 'what', 'launch'));
  insert into casino_rounds (user_id, game, bet, state) values (p_uid, 'rocket', p_bet, jsonb_build_object('crash', casino_rocket_crash(p_draw), 'auto', p_auto,
      'lift', clock_timestamp() + interval '1200 milliseconds')) returning * into r;
  return r;
exception when unique_violation then raise exception 'casino: your rocket is still up' using errcode = 'P0001';   -- two launches at once
end $$;
create or replace function public.casino_rocket_bet(p_bet bigint, p_auto int default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := casino_require_loser();
  perform casino_lounge_check(u, 'rocket');
  return casino_rocket_view(casino_rocket_start(u, p_bet, p_auto, casino_rand_int(10000000)));
end $$;
-- Get out. The instant is this call's first line, so neither a slow phone nor a wait inside the database changes what it pays.
create or replace function public.casino_rocket_cash(p_round bigint) returns jsonb language plpgsql security definer set search_path = public as $$
declare t timestamptz := clock_timestamp(); u uuid; r casino_rounds;
begin
  u := casino_require_loser();
  select * into r from casino_rounds where id = p_round and user_id = u and game = 'rocket' for update;
  if r.id is null then raise exception 'casino: no rocket of yours up there' using errcode = 'P0001'; end if;
  r := casino_rocket_settle(r, t, true);
  return casino_rocket_view(r) || case when r.status = 'open' then '{}' else jsonb_build_object('history', casino_history_rows(u, 'rocket')) end;
end $$;
-- Where is it? p_wait: answer when something happens, 4 s at most, instead of being asked over and over. Reads and a sleep: nothing
-- is written until the flight ends. Three may wait at once (each holds a connection); anybody else is told to ask again in a second.
create or replace function public.casino_rocket_state(p_round bigint default null, p_wait boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid; r casino_rounds; crash int; auto int; left_ double precision; slot int := 1;
begin
  u := casino_require_loser();
  select * into r from casino_rounds where user_id = u and game = 'rocket' and case when p_round is null then status = 'open' else id = p_round end;
  if r.id is null then return jsonb_build_object('round', null, 'balance', (select balance from casino_wallets where user_id = u), 'lounge', casino_lounge_view(u)); end if;
  if r.status = 'open' then
    crash := (r.state->>'crash')::int; auto := (r.state->>'auto')::int;
    left_ := extract(epoch from (r.state->>'lift')::timestamptz - clock_timestamp())
      + casino_rocket_secs(case when auto <= crash then auto when crash = 10000 then crash else crash + 1 end);
    if p_wait and left_ > 0 then
      while slot <= 3 and not pg_try_advisory_xact_lock(712266, slot) loop slot := slot + 1; end loop;
      if slot > 3 then return casino_rocket_view(r) || '{"again_ms": 1000}'; end if;
      perform pg_sleep(least(left_ + 0.005, 4));
    end if;
    if p_wait or left_ <= 0 then
      select * into r from casino_rounds where id = r.id for update;
      r := casino_rocket_settle(r, clock_timestamp());
    end if;
  end if;
  return casino_rocket_view(r) || case when r.status = 'open' then '{}' else jsonb_build_object('history', casino_history_rows(u, 'rocket')) end;
end $$;
-- A phone that died up there: the flight ends by the same rules (an automatic cash out still pays). Called by the next look at any
-- page (casino_enter); one indexed read when there's nothing.
create or replace function public.casino_rocket_sweep(p_uid uuid) returns void language plpgsql security definer set search_path = public as $$
declare r casino_rounds;
begin
  for r in select * from casino_rounds where user_id = p_uid and game = 'rocket' and status = 'open' for update skip locked loop
    perform casino_rocket_settle(r, clock_timestamp());
  end loop;
exception when others then raise warning 'casino_rocket_sweep: %', sqlerrm;   -- never keeps anybody out of the casino
end $$;

-- ---------------------------------------------------------------- merch: an order becomes a pass
-- Store-neutral down to the claim. A paid order whose email is a player's login gives that player the pass at
-- once. Any other waits to be claimed with its number and email, once. Refunded or cancelled ends its pass, for good: whatever
-- order the messages come in, and however many times.
create or replace function public.casino_merch_sum(p_email text) returns text language sql immutable as $$
  select encode(sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex') where btrim(coalesce(p_email, '')) <> ''
$$;
create or replace function public.casino_merch_code(p_code text) returns text language sql immutable as $$ select upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) $$;
create or replace function public.casino_merch_give(p_order bigint, p_uid uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  update casino_merch_orders set user_id = p_uid, claimed_at = now(), updated_at = now() where id = p_order and user_id is null and status = 'paid';
  if found then insert into casino_lounge_passes (user_id, kind, order_id) values (p_uid, 'order', p_order) on conflict (order_id) do nothing; end if;
end $$;
create or replace function public.casino_merch_order(p_store text, p_ref text, p_codes text[], p_email text, p_status text) returns text
language plpgsql security definer set search_path = public as $$
declare o casino_merch_orders; u uuid;
begin
  if coalesce(p_ref, '') = '' or length(p_ref) > 200 or p_status not in ('paid', 'refunded', 'cancelled') then return 'ignored'; end if;
  insert into casino_merch_orders (store, ref, codes, email_sum, status)
    values (p_store, p_ref, array(select distinct casino_merch_code(c) from unnest(p_codes || p_ref) c where casino_merch_code(c) <> ''), casino_merch_sum(p_email), p_status)
    on conflict (store, ref) do update set updated_at = now(),
      status = case when casino_merch_orders.status = 'paid' then excluded.status else casino_merch_orders.status end returning * into o;
  if o.status <> 'paid' then
    update casino_lounge_passes set ended_at = now(), ended_why = o.status where order_id = o.id and ended_at is null;
    return o.status;
  end if;
  if o.user_id is null and o.claimed_at is null then
    -- exactly one player with that login, and a team in the league
    select min(x.id::text)::uuid into u from auth.users x where casino_merch_sum(x.email) = o.email_sum and casino_allowed(casino_standing(x.id)) having count(*) = 1;
    if u is not null then perform casino_merch_give(o.id, u); return 'pass given'; end if;
    return 'waiting to be claimed';
  end if;
  return 'known';
end $$;
create or replace function public.casino_lounge_claim(p_code text, p_email text) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); o casino_merch_orders; why text;
begin
  if not casino_allowed(casino_standing(u)) then raise exception 'casino: league members only' using errcode = 'P0001'; end if;
  if not (select here from casino_home) then raise exception 'casino: Picky''s casino moved. Refresh the page.' using errcode = 'P0001', hint = 'casino_moved'; end if;
  if not casino_lounge_open() then raise exception 'casino: no such game' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('casino_lounge_claim:' || u::text));
  if (select count(*) from casino_lounge_tries where user_id = u and at > now() - interval '1 day') >= 10 then
    return '{"ok": false, "why": "That''s enough tries for today."}'; end if;
  insert into casino_lounge_tries (user_id) values (u);
  for i in 1..2 loop
    select * into o from casino_merch_orders where casino_merch_code(p_code) = any (codes)
      -- an order the store named no buyer for: its long number has to do, and nobody guesses 24 characters
      and (email_sum = casino_merch_sum(p_email) or (email_sum is null and length(casino_merch_code(p_code)) >= 24)) order by (status = 'paid') desc, id desc limit 1 for update;
    exit when o.id is not null or i = 2 or not casino_merch_sync();   -- a message that never came: ask the store, once
  end loop;
  why := case when o.id is null then 'No order with that number and email yet. It gets here once the shop starts making it.'
    when o.status <> 'paid' then 'That order was ' || o.status || '.'
    when o.claimed_at is not null and o.user_id is distinct from u then 'That order already let somebody in.' end;
  if why is not null then return jsonb_build_object('ok', false, 'why', why); end if;
  perform casino_merch_give(o.id, u);
  return jsonb_build_object('ok', true, 'lounge', casino_lounge_view(u));
end $$;

-- ---------- the store: Printify, and nothing above or below knows it. Its messages are signed with a word of ours (Vault
-- 'casino_merch_secret') and carry only an order's id, so the order itself is read back from its API (Vault 'casino_merch_token').
-- Without both, and the shop's id in casino_lounge_cfg, no message is believed. Another store = another copy of these four.
create or replace function public.casino_merch_get(p_path text) returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text; shop text; st int; body text;
begin
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'casino_merch_token';
  select shop_id into shop from casino_lounge_cfg where id;
  if tok is null or shop is null then raise exception 'casino_merch: no store connected'; end if;
  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '1500');
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '4000');
  select x.status, x.content into st, body from extensions.http(('GET', 'https://api.printify.com/v1/shops/' || shop || p_path,
    array[extensions.http_header('Authorization', 'Bearer ' || tok), extensions.http_header('User-Agent', 'order-check')], null, null)::extensions.http_request) x;
  if st = 404 then return null; end if;
  if st <> 200 then raise exception 'casino_merch: the store answered %', st; end if;
  return body::jsonb;
end $$;
-- One order as the store tells it. Paid = it's being printed or further: before that the money may still fall through.
create or replace function public.casino_merch_take(o jsonb) returns text language plpgsql security definer set search_path = public as $$
declare st text := case when o->>'status' in ('sending-to-production', 'in-production', 'partially-fulfilled', 'fulfilled') then 'paid'
  when o->>'status' = 'canceled' then 'cancelled' end;
begin
  -- samples, orders typed in by hand and reprints aren't somebody buying something
  if st is null or o->'metadata'->>'order_type' in ('sample', 'manual') or coalesce((o->'metadata'->>'is_reprint')::boolean, false) then return 'ignored'; end if;
  return casino_merch_order('printify', o->>'id', array[o->>'app_order_id', o->'metadata'->>'shop_order_id', o->'metadata'->>'shop_order_label'], o->'address_to'->>'email', st);
end $$;
-- The newest orders, for a message that got lost. False: no store, or it didn't answer.
create or replace function public.casino_merch_sync() returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform casino_merch_take(o) from jsonb_array_elements(casino_merch_get('/orders.json?limit=50')->'data') o;
  return true;
exception when others then raise warning 'casino_merch_sync: %', sqlerrm; return false;
end $$;
-- The store's message, as it came (supabase/functions/merch-order). An error here makes the store send it again.
create or replace function public.casino_merch_hook(p_body text, p_sig text) returns text language plpgsql security definer set search_path = public as $$
declare sec text; b jsonb; ref text; o jsonb;
begin
  if not (select here from casino_home) then raise exception 'casino_merch: the casino moved'; end if;
  select decrypted_secret into sec from vault.decrypted_secrets where name = 'casino_merch_secret';
  if length(sec) >= 32 and sha256(convert_to('sha256=' || encode(extensions.hmac(convert_to(p_body, 'UTF8'), convert_to(sec, 'UTF8'), 'sha256'), 'hex'), 'UTF8')) = sha256(convert_to(p_sig, 'UTF8')) then null;
  else return 'refused'; end if;
  b := p_body::jsonb; ref := b->'resource'->>'id';
  if b->>'type' !~ '^order:' or ref !~ '^[A-Za-z0-9_-]{6,64}$' or b->'resource'->'data'->>'shop_id' is distinct from (select shop_id from casino_lounge_cfg where id) then return 'ignored'; end if;
  update casino_lounge_cfg set heard_at = now() where id;
  if b->>'type' = 'order:refunded' then return casino_merch_order('printify', ref, '{}', null, 'refunded'); end if;   -- it never says how much: any refund counts
  o := casino_merch_get('/orders/' || ref || '.json');
  if o->>'id' is distinct from ref then return 'ignored'; end if;
  return casino_merch_take(o);
end $$;

-- For tools/casino/store.mjs: which shop is ours, what it sells (and open for business, once it's proved), and closing it.
create or replace function public.casino_store_shop(p_id text) returns text language sql security definer set search_path = public as $$
  update casino_lounge_cfg set shop_id = p_id where id returning shop_id $$;
create or replace function public.casino_store_put(p_items jsonb, p_open boolean) returns int language plpgsql security definer set search_path = public as $$
begin
  if jsonb_array_length(p_items) = 0 then raise exception 'casino_store: nothing to sell'; end if;
  delete from casino_store_items where id not in (select i->>'id' from jsonb_array_elements(p_items) i);
  insert into casino_store_items select * from jsonb_populate_recordset(null::casino_store_items, p_items)
    on conflict (id) do update set sort = excluded.sort, name = excluded.name, blurb = excluded.blurb, price = excluded.price, url = excluded.url, img = excluded.img;
  if p_open then update casino_lounge_cfg set store = true, open = true where id; end if;
  return jsonb_array_length(p_items);
end $$;
create or replace function public.casino_store_shut() returns boolean language sql security definer set search_path = public as $$
  update casino_lounge_cfg set store = false where id returning store $$;
-- By hand (tools/casino/lounge.sh): a gift or a preview for one team, or taking it back.
create or replace function public.casino_lounge_set(p_team text, p_kind text) returns text language plpgsql security definer set search_path = public as $$
declare u uuid; n int;
begin
  select min(user_id::text)::uuid, count(distinct user_id) into u, n from teams where lower(team_name) = lower(p_team) and user_id is not null and not coalesce(is_exhibition, false);
  if n <> 1 then return 'no single player with a team called ' || p_team; end if;
  if p_kind = 'end' then
    update casino_lounge_passes set ended_at = now(), ended_why = 'by hand' where user_id = u and ended_at is null; get diagnostics n = row_count;
    return n || ' passes ended for ' || p_team;
  end if;
  if exists (select 1 from casino_lounge_passes where user_id = u and kind = p_kind and ended_at is null) then return p_team || ' already has a ' || p_kind; end if;
  insert into casino_lounge_passes (user_id, kind) values (u, p_kind);
  return p_kind || ' given to ' || p_team;
end $$;

-- ---------------------------------------------------------------- the floor around it
-- Taken as they were on 2026-12-26 (casino_feed_net, casino_feed, casino_house: 20261227000000 and before; casino_enter, casino_status:
-- 20261225200000), each with the lounge's one line. While it's hidden, what a preview player does shows up nowhere.
CREATE OR REPLACE FUNCTION public.casino_feed_net(p_row casino_ledger)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p_row.delta - coalesce(case p_row.game
    when 'slots' then (p_row.note->>'bet')::bigint
    when 'roulette' then (p_row.note->>'bet')::bigint
    when 'plinko' then case when casino_lounge_open() then (p_row.note->>'bet')::bigint else p_row.delta end   -- hidden: not a win anybody sees
    when 'rocket' then case when casino_lounge_open() then (p_row.note->>'bet')::bigint else p_row.delta end
    when 'craps' then (p_row.note->>'stake')::bigint
    when 'poker' then (select r.bet from public.casino_rounds r
                        where p_row.note ? 'round_id' and r.id = (p_row.note->>'round_id')::bigint)
                      -- video poker double up: only the hand's own win counts (bonus_cap)
                      + greatest(0, p_row.delta - coalesce((p_row.note->>'bonus_cap')::bigint, p_row.delta))
    when 'blackjack' then (select -sum(x.delta) from public.casino_ledger x
                            where x.user_id = p_row.user_id and x.game = 'blackjack' and x.id < p_row.id
                              and x.note->>'table' = p_row.note->>'table' and x.note->>'hand' = p_row.note->>'hand')
    when 'race' then (select -sum(x.delta) from public.casino_ledger x
                       where x.user_id = p_row.user_id and x.game = 'race' and x.id < p_row.id
                         and x.note->>'table_id' = p_row.note->>'table_id' and x.note->>'race_no' = p_row.note->>'race_no')
  end, 0)
$function$;

CREATE OR REPLACE FUNCTION public.casino_feed()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', public.casino_name(l.user_id), 'game', l.game,
                                        'delta', l.delta, 'at', l.created_at, 'net', l.net,
                                        'kind', case when l.game = 'promo' and l.note->>'kind' = 'nye' then 'nye' end)
                     order by l.id desc)
      from (select c.*, case when c.game in ('slots', 'roulette', 'craps', 'poker', 'blackjack', 'race', 'plinko', 'rocket') then public.casino_feed_net(c) end as net from public.casino_ledger c
             where c.game in ('welcome', 'broke')
                -- a big payout (stake included) that actually won something. Hold'em
                -- credits are cash-outs of a stack, not wins, so they stay off the
                -- feed; refunds (a changed race bet) and pushes are not wins either.
                or (c.delta >= 1000 and c.game <> 'holdem'
                    and c.game <> 'bug'
                    and not coalesce(c.note->>'refund' = 'true', false)
                    and public.casino_feed_net(c) > 0)
             order by c.id desc limit 15) l), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.casino_house()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'by_game', coalesce((select jsonb_object_agg(game, net - case when game = 'sportsbook' then (select chips from sports) else 0 end) from g where game not in ('plinko', 'rocket') or casino_lounge_open()), '{}'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public.casino_record_marks(p_row casino_results, p_streak integer)
 RETURNS TABLE(key text, value numeric, detail jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select 'bj_streak', p_streak, null::jsonb where p_row.game = 'blackjack' and p_row.payout > p_row.bet and p_streak >= 2
  union all
  select 'bj_cards', max(jsonb_array_length(h->'cards')), null from jsonb_array_elements(case when p_row.game = 'blackjack' and jsonb_typeof(p_row.summary->'hands') = 'array' then p_row.summary->'hands' else '[]' end) h
   where h->>'result' = 'win' having max(jsonb_array_length(h->'cards')) >= 5
  union all
  select 'slot_x', round((p_row.summary->>'pay')::numeric / p_row.bet, 1), jsonb_build_object('machine', p_row.kind, 'pay', p_row.summary->'pay')
   where p_row.game = 'slots' and (p_row.summary->>'pay')::numeric >= 5 * p_row.bet
  union all
  select 'big_win', p_row.payout - p_row.bet, jsonb_build_object('game', p_row.game) where p_row.payout - p_row.bet >= 1000
    and p_row.game not in ('plinko', 'rocket')   -- a pass buys no place on the wall
$function$;

CREATE OR REPLACE FUNCTION public.casino_enter()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid := auth.uid(); s text; created boolean := false; b bigint;
begin
  s := public.casino_standing(u);
  if not public.casino_allowed(s) then
    return jsonb_build_object('standing', s, 'allowed', false);
  end if;
  perform public.casino_rocket_sweep(u);
  insert into public.casino_wallets (user_id, balance) values (u, 0)
  on conflict (user_id) do nothing
  returning true into created;
  if coalesce(created, false) then
    update public.casino_wallets
       set lord_seen_reign = coalesce((select l.reign from public.casino_lord l where l.active), 0) where user_id = u;
    b := public.casino_apply(u, 'welcome', 10000, null);
  else
    select balance into b from public.casino_wallets where user_id = u;
  end if;
  return jsonb_build_object('standing', s, 'allowed', true, 'first_visit', coalesce(created, false), 'balance', b,
    'name', public.casino_name(u), 'lord', public.casino_lord_view(u), 'diamond', public.casino_diamond_view(u),
    'phrase', public.casino_reload_phrase(), 'closed', public.casino_closed(u))
    || jsonb_strip_nulls(jsonb_build_object('lounge', public.casino_lounge_view(u), 'store', nullif(public.casino_store_on(u), false)));
end $function$;

CREATE OR REPLACE FUNCTION public.casino_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid := auth.uid(); s text; b bigint; d jsonb;
begin
  s := public.casino_standing(u);
  if public.casino_allowed(s) then
    select balance into b from public.casino_wallets where user_id = u;
    d := public.casino_diamond_view(u);
  end if;
  return jsonb_build_object('standing', s, 'allowed', public.casino_allowed(s), 'balance', b,
    'riding', public.casino_riding(u), 'name', public.casino_name(u), 'lord', public.casino_lord_view(u),
    'diamond', d, 'phrase', public.casino_reload_phrase(), 'closed', public.casino_closed(u))
    || jsonb_strip_nulls(jsonb_build_object('lounge', public.casino_lounge_view(u), 'store', nullif(public.casino_store_on(u), false)));
end $function$;

-- Who may call what. Closed to everybody, then the page's calls to signed-in players, and the store's one to its edge function.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname ~ '^casino_(lounge|plinko|rocket|merch|store)(_|$)' loop
    execute format('revoke execute on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('casino_plinko_bet', 'casino_rocket_bet', 'casino_rocket_cash', 'casino_rocket_state', 'casino_lounge_claim', 'casino_store') then
      execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.proname = 'casino_merch_hook' then execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;
