-- Tax the Rich goes to everybody else (Charlie, 2026-12-28: "Picky's rich tax should be redistributed to the rest of the league members", then
-- "Once they hit 10m they don't get any of the split tho"). docs/casino.md, "Tax the Rich". Additive only. Starts off: tools/casino/tiers.sh on share.
--
-- Who pays, how much and when is 20261231020000's and 20261231050000's, unchanged. What has to hold:
--   * a bill is split once, whatever reruns or comes in late: casino_tax.split_at, and casino_tax_shares' key (one share a player a bill)
--   * equal shares, rounded down, so never more than was collected. What doesn't divide (under a chip a player) goes to nobody.
--   * in: a league member with a team and a wallet, worth under 10,000,000 (wallet + felt, as the tax counts it) at that moment. Out: that line and
--     over, taxed that day or not; whoever paid the bill, for that bill; test players; somebody under arrest (custody ends at the next ledger row).
--   * a bill from before this, or taken while it was off, has no pot: never split later
--   * a ledger row 'taxshare': not a win, not the house's loss, not in the feed
set local lock_timeout = '5s';
alter table public.casino_tier_cfg drop constraint casino_tier_cfg_part_check, add constraint casino_tier_cfg_part_check check (part in ('tax', 'prizes', 'tower', 'ladder', 'share'));
insert into public.casino_tier_cfg (part) values ('share') on conflict (part) do nothing;
alter table public.casino_tax
  add column if not exists pot bigint,             -- what this bill gives to the split; null = from before there was one, or it was off
  add column if not exists split_at timestamptz,
  add column if not exists heads int;              -- between how many
create table if not exists public.casino_tax_shares (
  payer     uuid not null,
  day       date not null,
  user_id   uuid not null references auth.users(id) on delete cascade,
  amount    bigint not null check (amount > 0),
  ledger_id bigint,                                -- the row that paid it (a player's shares of one morning are one row)
  told_at   timestamptz,                           -- when the player saw "your cut"
  primary key (payer, day, user_id),
  foreign key (payer, day) references public.casino_tax (user_id, day) on delete cascade);
create index if not exists casino_tax_shares_untold on public.casino_tax_shares (user_id) where told_at is null;
alter table public.casino_tax_shares enable row level security;
revoke all on public.casino_tax_shares from public, anon, authenticated;
grant all on public.casino_tax_shares to service_role;

create or replace function public.casino_tax_gets(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_allowed(casino_standing(p_uid)) and not casino_is_test(p_uid) and not casino_in_custody(p_uid) and casino_total(p_uid) < casino_tax_line('tenm')
$$;

-- Every bill that hasn't been split, all or nothing. Null = nothing to split. A wallet somebody is holding for longer than half a second: an
-- error, and casino_tax_run asks again next hour (so this never waits long with other wallets in its hands).
create or replace function public.casino_tax_split() returns text language plpgsql volatile security definer set search_path = public set lock_timeout = '500ms' as $$
declare ids uuid[]; who uuid[]; b record; r record; n int; bills int := 0; paid bigint := 0; lid bigint;
begin
  if not casino_tier_on('tax') or not casino_tier_on('share') then return null; end if;
  perform 1 from casino_tax where pot > 0 and split_at is null order by user_id, day for update;
  if not found then return null; end if;
  perform 1 from casino_wallets w where casino_tax_gets(w.user_id) order by w.user_id for update;
  select coalesce(array_agg(w.user_id), '{}') into ids from casino_wallets w where casino_tax_gets(w.user_id);   -- once for all of them, so the order of the bills changes nothing
  for b in select * from casino_tax where pot > 0 and split_at is null order by user_id, day loop
    who := array_remove(ids, b.user_id); n := cardinality(who);
    if b.pot < n then n := 0; end if;      -- a few chips: not one each
    if n > 0 then insert into casino_tax_shares (payer, day, user_id, amount) select b.user_id, b.day, x, b.pot / n from unnest(who) x; end if;
    update casino_tax set split_at = now(), heads = n where user_id = b.user_id and day = b.day;
    bills := bills + 1;
  end loop;
  for r in select s.user_id, sum(s.amount)::bigint as amount, max(s.day) as day, count(*) as bills from casino_tax_shares s where s.ledger_id is null group by s.user_id order by s.user_id loop
    perform casino_apply(r.user_id, 'taxshare', r.amount, jsonb_build_object('what', 'Tax the Rich: an equal share', 'day', r.day, 'bills', r.bills));
    select max(id) into lid from casino_ledger where user_id = r.user_id and game = 'taxshare';
    update casino_tax_shares set ledger_id = lid where user_id = r.user_id and ledger_id is null;
    paid := paid + r.amount;
  end loop;
  return bills || ' split between ' || cardinality(ids) || ', ' || paid || ' handed out';
end $$;

-- As 20261231020000, and the bill says what there is to split.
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
  update casino_tax set state = case when amt > 0 then 'paid' else 'void' end, amount = amt, at = p_now,
         pot = case when amt > 0 and casino_tier_on('share') then amt end where user_id = p_uid and day = p_day;
  return case when amt > 0 then 'paid' else 'void' end;
end $$;

-- As 20261231050000, and once every bill it can take is taken, the split.
create or replace function public.casino_tax_run(p_now timestamptz default now()) returns text language plpgsql volatile security definer set search_path = public as $$
declare lt timestamp := p_now at time zone 'America/Chicago'; d date := lt::date; r record; n int := 0; k int := 0; res text; cut text;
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
  begin cut := casino_tax_split();
  exception when others then raise warning 'casino_tax_split: %', sqlerrm; cut := 'split later';      -- the bills stand, the next hour splits them
  end;
  return n || ' paid, ' || k || ' later' || coalesce('; ' || cut, '');
end $$;

-- As 20261231050000, and: is it shared out, between how many my bill went, and my own cut since I was last here.
create or replace function public.casino_tax_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb := casino_tax_cfg(); t text; n jsonb; b jsonb; s jsonb;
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
  select jsonb_build_object('amount', sum(x.amount), 'days', count(*), 'day', max(x.day), 'today', max(x.day) = casino_chicago_day(), 'heads', case when count(*) = 1 then nullif(max(x.heads), 0) end) into b
    from casino_tax x where x.user_id = p_uid and x.state = 'paid' and x.told_at is null having count(*) > 0;
  select jsonb_build_object('amount', sum(x.amount), 'days', count(distinct x.day), 'today', max(x.day) = casino_chicago_day(), 'pot', sum(y.pot)) into s
    from casino_tax_shares x join casino_tax y on y.user_id = x.payer and y.day = x.day where x.user_id = p_uid and x.told_at is null having count(*) > 0;
  return jsonb_strip_nulls(jsonb_build_object('tenm', c->'tenm', 'club100', c->'club100', 'hour', c->'hour', 'keep', c->'keep',
    'at', jsonb_build_object('tenm', casino_tax_line('tenm'), 'club100', casino_tax_line('club100')), 'share', nullif(casino_tier_on('share'), false), 'notice', n, 'bill', b, 'cut', s));
end $$;
-- As 20261231050000; 'cut' = the note about my share was on the screen.
create or replace function public.casino_tax_seen(p_what text) returns void language plpgsql volatile security definer set search_path = public as $$
declare u uuid := casino_require_loser();
begin
  if p_what = 'bill' then
    update casino_tax set told_at = now() where user_id = u and state = 'paid' and told_at is null;
  elsif p_what = 'cut' then
    update casino_tax_shares set told_at = now() where user_id = u and told_at is null;
  elsif p_what = 'under' then
    update casino_tax_notices set seen_at = now(), lapsed = true, show_once = false, start_now = false where user_id = u and show_once and seen_at is null;
  elsif p_what in ('tenm', 'club100') and casino_tier_on('tax') then
    -- once it's seen it's seen: saying it again doesn't move the first bill. The big club's pop-up covers the small club too.
    insert into casino_tax_notices as x (user_id, tier, seen_at) select u, t, now() from unnest(case p_what when 'club100' then array['tenm', 'club100'] else array['tenm'] end) t
      where casino_total(u) >= casino_tax_line(p_what)
      on conflict (user_id, tier) do update set seen_at = now(), lapsed = false, show_once = false where x.seen_at is null or x.lapsed;
  end if;
end $$;

-- The house's books and the feed as they are on this database, each with the new row left out.
do $$ declare d text; f record; begin
  for f in select * from (values ('public.casino_house()', '''bailout'', ''tax'')', '''bailout'', ''tax'', ''taxshare'')'),
                                 ('public.casino_feed()', 'c.game <> ''bug''', 'c.game not in (''bug'', ''taxshare'')')) v(fn, a, b) loop
    d := pg_get_functiondef(f.fn::regprocedure);
    continue when position('taxshare' in d) > 0;
    if position(f.a in d) = 0 then raise exception '% looks different: leave taxshare out by hand', f.fn; end if;
    execute replace(d, f.a, f.b);
  end loop;
end $$;

revoke execute on function public.casino_tax_gets(uuid), public.casino_tax_split() from public, anon, authenticated;
grant execute on function public.casino_tax_gets(uuid), public.casino_tax_split() to service_role;
