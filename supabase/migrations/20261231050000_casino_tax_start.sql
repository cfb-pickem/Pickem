-- Tax the Rich, starting now (Charlie, 2026-12-27: "Tax the rich should start today rn"). docs/casino.md, "Tax the Rich". Additive only.
-- casino_tax_start(): everybody in a club this minute gets today's bill now and every 5 AM after it, without the free day. Still one bill a
-- player a day, through the same casino_tax_take. They still get the pop-up once, with the right day on it. Anybody who joins (or comes back
-- after falling out) later has the pop-up and the free day as before.
alter table public.casino_tax_notices add column if not exists start_now boolean not null default false;   -- billed without the free day, until they fall out

create or replace function public.casino_tax_started(p_uid uuid, p_tier text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_tax_notices n where n.user_id = p_uid and n.tier = p_tier and n.start_now and not n.lapsed)
$$;
-- As 20261231020000, or started by hand.
create or replace function public.casino_tax_rate(p_uid uuid, p_now timestamptz) returns bigint language plpgsql stable security definer set search_path = public as $$
declare c jsonb := casino_tax_cfg(); told timestamptz := p_now - make_interval(days => (c->>'days')::int); t text := casino_tax_tier(casino_total(p_uid));
begin
  if t = 'club100' and (casino_tax_told(p_uid, 'club100', told) or casino_tax_started(p_uid, 'club100')) then return (c->>'club100')::bigint; end if;
  if t is not null and (casino_tax_told(p_uid, 'tenm', told) or casino_tax_started(p_uid, 'tenm')) then return (c->>'tenm')::bigint; end if;
  return 0;
end $$;

-- As 20261231020000, and somebody started by hand who fell out before seeing the pop-up starts over too.
create or replace function public.casino_tax_run(p_now timestamptz default now()) returns text language plpgsql volatile security definer set search_path = public as $$
declare lt timestamp := p_now at time zone 'America/Chicago'; d date := lt::date; r record; n int := 0; k int := 0; res text;
begin
  if not casino_tier_on('tax') then return 'off'; end if;
  if extract(hour from lt) < (casino_tax_cfg()->>'hour')::int then return 'early'; end if;
  if casino_house_closed() then return 'closed'; end if;
  insert into casino_tax_days (day, at) values (d, p_now) on conflict (day) do nothing;
  if found then
    update casino_tax set state = 'void', at = p_now where state = 'due' and day < d;      -- a day that never got collected is forgiven
    update casino_tax_notices t set lapsed = true, start_now = false where (t.seen_at is not null or t.start_now) and not t.lapsed and casino_total(t.user_id) < casino_tax_line(t.tier);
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

create or replace function public.casino_tax_start(p_now timestamptz default now()) returns text language plpgsql volatile security definer set search_path = public as $$
declare d date := (p_now at time zone 'America/Chicago')::date;
begin
  if not casino_tier_on('tax') then return 'off'; end if;
  if casino_house_closed() then return 'closed'; end if;
  insert into casino_tax_notices as x (user_id, tier, show_once, start_now)
    select w.user_id, t.tier, true, true from casino_wallets w cross join (values ('tenm'), ('club100')) t(tier)
     where casino_total(w.user_id) >= casino_tax_line(t.tier) and (t.tier = 'tenm' or casino_extra_on('club100'))
    on conflict (user_id, tier) do update set start_now = true, lapsed = false, seen_at = case when x.lapsed then null else x.seen_at end;
  if exists (select 1 from casino_tax_days where day = d) then      -- 5 AM has been and gone: today's list gets the people it left out
    insert into casino_tax (user_id, day, at) select w.user_id, d, p_now from casino_wallets w where casino_tax_rate(w.user_id, p_now) > 0 on conflict do nothing;
    update casino_tax_days set owed = (select count(*) from casino_tax where day = d) where day = d;
  end if;
  return casino_tax_run(p_now);
end $$;

-- As 20261231020000, and the first bill of somebody started by hand is the next 5 AM.
create or replace function public.casino_tax_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb := casino_tax_cfg(); t text; n jsonb; b jsonb;
begin
  if not casino_tier_on('tax') then return null; end if;
  t := casino_tax_tier(casino_total(p_uid));
  if t is not null and not casino_tax_told(p_uid, t, now()) then
    n := jsonb_build_object('kind', 'join', 'tier', t, 'rate', c->t,
      'first', casino_tax_first(now() - case when casino_tax_started(p_uid, t) then make_interval(days => (c->>'days')::int) else interval '0' end),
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
-- As 20261231020000; 'under' ends a start by hand as well: back over the line is the pop-up and the free day.
create or replace function public.casino_tax_seen(p_what text) returns void language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin
  if p_what = 'bill' then
    update casino_tax set told_at = now() where user_id = u and state = 'paid' and told_at is null;
  elsif p_what = 'under' then
    update casino_tax_notices set seen_at = now(), lapsed = true, show_once = false, start_now = false where user_id = u and show_once and seen_at is null;
  elsif p_what in ('tenm', 'club100') and casino_tier_on('tax') then
    -- once it's seen it's seen: saying it again doesn't move the first bill. The big club's pop-up covers the small club too.
    insert into casino_tax_notices as x (user_id, tier, seen_at) select u, t, now() from unnest(case p_what when 'club100' then array['tenm', 'club100'] else array['tenm'] end) t
      where casino_total(u) >= casino_tax_line(p_what)
      on conflict (user_id, tier) do update set seen_at = now(), lapsed = false, show_once = false where x.seen_at is null or x.lapsed;
  end if;
end $$;

revoke execute on function public.casino_tax_started(uuid, text), public.casino_tax_start(timestamptz) from public, anon, authenticated;
grant execute on function public.casino_tax_started(uuid, text), public.casino_tax_start(timestamptz) to service_role;
