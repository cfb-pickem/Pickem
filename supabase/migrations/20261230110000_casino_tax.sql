-- Tax the Rich (Charlie, 2026-12-26: "picky is going to deduct ... from their balance every day for income equality", then "500k a day in the
-- 10m club and 1m a day in the 100m club actually"). docs/casino.md, "Tax the Rich". Additive only. Starts off: tools/casino/tiers.sh.
--
-- Once a Chicago day, at 5 AM, worth 10,000,000 or more (wallet + felt, as the crown counts it) costs 500,000 and worth 100,000,000 or more
-- costs 1,000,000. The money leaves the game. What has to hold:
--   * nobody is billed before the pop-up has been on their screen for a whole day (casino_tax_notices); fall out of the club, and coming back
--     starts with the pop-up again
--   * one bill a player a day: casino_tax's key, and casino_tax_days decides once who owes. A day nobody ran is a day nobody pays.
--   * only from the wallet, never the last 100,000 of it, never while a hand is open (it waits for the end of the hand, that day only)
--   * a ledger row 'tax': not a gambling loss, not the house's winnings, and never the start of a margin call (casino_taxed_out)

-- The switches of everything the rich get: tax, prizes, tower, ladder.
create table if not exists public.casino_tier_cfg (part text primary key check (part in ('tax', 'prizes', 'tower', 'ladder')), enabled boolean not null default false);
insert into public.casino_tier_cfg (part) values ('tax'), ('prizes'), ('tower'), ('ladder') on conflict (part) do nothing;
create table if not exists public.casino_tax_notices (
  user_id   uuid not null references auth.users(id) on delete cascade,
  tier      text not null check (tier in ('tenm', 'club100')),
  seen_at   timestamptz,                          -- when the pop-up was on the screen: the first bill is at least a day later
  lapsed    boolean not null default false,       -- was under the line when the taxman came by: coming back starts over
  show_once boolean not null default false,       -- show it even if under the line (tiers.sh tax-show)
  primary key (user_id, tier));
create table if not exists public.casino_tax_days (day date primary key, at timestamptz not null default now(), owed int not null default 0);
create table if not exists public.casino_tax (
  user_id   uuid not null references auth.users(id) on delete cascade,
  day       date not null,
  amount    bigint not null default 0 check (amount >= 0),
  state     text not null default 'due' check (state in ('due', 'paid', 'void')),
  at        timestamptz not null default now(),
  told_at   timestamptz,                          -- when the player saw "Picky collected"
  primary key (user_id, day));
do $$ declare t text; begin
  foreach t in array array['casino_tier_cfg', 'casino_tax_notices', 'casino_tax_days', 'casino_tax'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

create or replace function public.casino_tier_on(p_part text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from casino_tier_cfg where part = p_part), false)
$$;
create or replace function public.casino_tax_cfg() returns jsonb language sql stable as $$
  select '{"tenm": 500000, "club100": 1000000, "hour": 5, "keep": 100000, "days": 1}'::jsonb
$$;
create or replace function public.casino_tax_line(p_tier text) returns bigint language sql stable security definer set search_path = public as $$
  select case p_tier when 'club100' then (casino_club100_cfg()->>'at')::bigint else (casino_vip_cfg()->>'tenm_at')::bigint end
$$;
-- The club somebody's worth puts them in, for the tax: null, 'tenm' or 'club100' (once that club is open).
create or replace function public.casino_tax_tier(p_total bigint) returns text language sql stable security definer set search_path = public as $$
  select case when p_total >= casino_tax_line('club100') and casino_extra_on('club100') then 'club100' when p_total >= casino_tax_line('tenm') then 'tenm' end
$$;
create or replace function public.casino_tax_told(p_uid uuid, p_tier text, p_before timestamptz) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_tax_notices n where n.user_id = p_uid and n.tier = p_tier and not n.lapsed and n.seen_at <= p_before)
$$;
-- What this player owes right now: the rate of the club they're in, if they were told at least a day ago.
create or replace function public.casino_tax_rate(p_uid uuid, p_now timestamptz) returns bigint language plpgsql stable security definer set search_path = public as $$
declare c jsonb := casino_tax_cfg(); told timestamptz := p_now - make_interval(days => (c->>'days')::int); t text := casino_tax_tier(casino_total(p_uid));
begin
  if t = 'club100' and casino_tax_told(p_uid, 'club100', told) then return (c->>'club100')::bigint; end if;
  if t is not null and casino_tax_told(p_uid, 'tenm', told) then return (c->>'tenm')::bigint; end if;
  return 0;
end $$;
-- The first 5 AM that is at least a day after p_seen.
create or replace function public.casino_tax_first(p_seen timestamptz) returns timestamptz language sql stable set search_path = public as $$
  select min(x) from (select ((p_seen at time zone 'America/Chicago')::date + d + make_interval(hours => (casino_tax_cfg()->>'hour')::int)) at time zone 'America/Chicago' as x
                        from generate_series(0, 1 + (casino_tax_cfg()->>'days')::int) d) y
   where x >= p_seen + make_interval(days => (casino_tax_cfg()->>'days')::int)
$$;

-- One player's bill for one day. 'paid', 'void' (nothing to take after all), 'later' (a hand is open) or 'done' (somebody else has it).
create or replace function public.casino_tax_take(p_uid uuid, p_day date, p_now timestamptz) returns text language plpgsql volatile security definer set search_path = public as $$
declare w casino_wallets; amt bigint; rate bigint;
begin
  perform 1 from casino_tax where user_id = p_uid and day = p_day and state = 'due' for update skip locked;
  if not found then return 'done'; end if;
  select * into w from casino_wallets where user_id = p_uid for update;
  if exists (select 1 from casino_seats s where s.user_id = p_uid and s.left_at is null and s.riding > 0 and s.last_seen > p_now - interval '30 minutes')
     or exists (select 1 from casino_rounds r where r.user_id = p_uid and r.status = 'open' and r.updated_at > p_now - interval '30 minutes') then
    return 'later';      -- half an hour without a move isn't a hand anymore; what's bet stays bet either way, this is the wallet
  end if;
  rate := case when casino_in_custody(p_uid) then 0 else casino_tax_rate(p_uid, p_now) end;
  amt := least(rate, greatest(0, w.balance - (casino_tax_cfg()->>'keep')::bigint));
  if amt > 0 then
    perform casino_apply(p_uid, 'tax', -amt, jsonb_build_object('what', 'Tax the Rich: income equality', 'day', p_day, 'rate', rate));
  end if;
  update casino_tax set state = case when amt > 0 then 'paid' else 'void' end, amount = amt, at = p_now where user_id = p_uid and day = p_day;
  return case when amt > 0 then 'paid' else 'void' end;
end $$;

-- The taxman. Asked every hour; the first time at or after 5 AM decides who owes that day, the rest only finish what a hand held up.
create or replace function public.casino_tax_run(p_now timestamptz default now()) returns text language plpgsql volatile security definer set search_path = public as $$
declare lt timestamp := p_now at time zone 'America/Chicago'; d date := lt::date; r record; n int := 0; k int := 0; res text;
begin
  if not casino_tier_on('tax') then return 'off'; end if;
  if extract(hour from lt) < (casino_tax_cfg()->>'hour')::int then return 'early'; end if;
  if casino_house_closed() then return 'closed'; end if;
  insert into casino_tax_days (day, at) values (d, p_now) on conflict (day) do nothing;
  if found then
    update casino_tax set state = 'void', at = p_now where state = 'due' and day < d;      -- a day that never got collected is forgiven
    update casino_tax_notices t set lapsed = true where t.seen_at is not null and not t.lapsed and casino_total(t.user_id) < casino_tax_line(t.tier);
    insert into casino_tax (user_id, day, at) select w.user_id, d, p_now from casino_wallets w where casino_tax_rate(w.user_id, p_now) > 0 on conflict do nothing;
    get diagnostics n = row_count;
    update casino_tax_days set owed = n where day = d;
  end if;
  n := 0;
  for r in select t.user_id from casino_tax t where t.day = d and t.state = 'due' order by t.user_id loop
    begin
      res := casino_tax_take(r.user_id, d, p_now);
      if res = 'paid' then n := n + 1; elsif res = 'later' then k := k + 1; end if;
    exception when others then raise warning 'casino_tax_run %: %', r.user_id, sqlerrm; k := k + 1;
    end;
  end loop;
  return n || ' paid, ' || k || ' later';
end $$;

-- What the page shows me: the pop-up I haven't seen, what Picky collected since I was last here. Rides along with casino_prizes().
create or replace function public.casino_tax_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb := casino_tax_cfg(); t text; n jsonb; b jsonb;
begin
  if not casino_tier_on('tax') then return null; end if;
  t := casino_tax_tier(casino_total(p_uid));
  if t is not null and not casino_tax_told(p_uid, t, now()) then
    n := jsonb_build_object('kind', 'join', 'tier', t, 'rate', c->t, 'first', casino_tax_first(now()),
      'back', exists (select 1 from casino_tax_notices x where x.user_id = p_uid and x.tier = t and x.seen_at is not null and not x.show_once),
      'new', nullif(exists (select 1 from casino_tax_notices x where x.user_id = p_uid and x.tier = t and x.show_once), false));   -- in the club before there was a tax
  elsif t is null and exists (select 1 from casino_tax_notices x where x.user_id = p_uid and x.show_once and x.seen_at is null) then
    n := jsonb_build_object('kind', 'under', 'tier', 'tenm', 'rate', c->'tenm');
  end if;
  select jsonb_build_object('amount', sum(x.amount), 'days', count(*), 'day', max(x.day), 'today', max(x.day) = casino_chicago_day()) into b
    from casino_tax x where x.user_id = p_uid and x.state = 'paid' and x.told_at is null having count(*) > 0;
  return jsonb_strip_nulls(jsonb_build_object('tenm', c->'tenm', 'club100', c->'club100', 'hour', c->'hour', 'keep', c->'keep',
    'at', jsonb_build_object('tenm', casino_tax_line('tenm'), 'club100', casino_tax_line('club100')), 'notice', n, 'bill', b));
end $$;
-- The page says it was on the screen: 'tenm' or 'club100' (a pop-up), 'under' (shown to somebody below the line), 'bill' (the collected note).
create or replace function public.casino_tax_seen(p_what text) returns void language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin
  if p_what = 'bill' then
    update casino_tax set told_at = now() where user_id = u and state = 'paid' and told_at is null;
  elsif p_what = 'under' then
    update casino_tax_notices set seen_at = now(), lapsed = true, show_once = false where user_id = u and show_once and seen_at is null;
  elsif p_what in ('tenm', 'club100') and casino_tier_on('tax') then
    -- once it's seen it's seen: saying it again doesn't move the first bill. The big club's pop-up covers the small club too.
    insert into casino_tax_notices as x (user_id, tier, seen_at) select u, t, now() from unnest(case p_what when 'club100' then array['tenm', 'club100'] else array['tenm'] end) t
      where casino_total(u) >= casino_tax_line(p_what)
      on conflict (user_id, tier) do update set seen_at = now(), lapsed = false, show_once = false where x.seen_at is null or x.lapsed;
  end if;
end $$;

-- As 20261229005000, and a tax isn't something the house won.
create or replace function public.casino_house()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with g as (
    select c.game, -sum(c.delta) as net
      from public.casino_ledger c
     where c.game not in ('welcome', 'broke', 'test', 'margin', 'bailout', 'tax')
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
$$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'casino\_tax\_%' or p.proname = 'casino_tier_on') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname = 'casino_tax_seen' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('casino-tax', '0 * * * *', 'select public.casino_tax_run()');
  end if;
end $$;
