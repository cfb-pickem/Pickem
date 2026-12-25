-- The casino in its own database (Charlie, 12-25: "I'm not paying but I want to play so figure it out").
-- docs/casino.md, "Its own database". This file runs on BOTH databases, and changes nothing until casino_home_set() is called.
--
--   part  what this database is: 'football' (the site) or 'casino' (the casino's own).
--   here  is the casino played in THIS database? Exactly one of the two says yes.
-- Not here: players and programs lose EXECUTE on every casino_* function (the page then asks the other database,
-- js/casinoHome.js) and nothing can write a wallet or the ledger. So a chip can't change in two places.

create table if not exists public.casino_home (
  id boolean primary key default true check (id),
  part text not null default 'football' check (part in ('football', 'casino')),
  here boolean not null default true,
  moved_at timestamptz,
  grants jsonb not null default '[]',   -- what casino_home_set(false) took away, for the way back
  link_url text,                        -- the other database: its address and public key
  link_key text,
  sent_id bigint, sent_at timestamptz,  -- the last message to it (net._http_response says if it arrived)
  sent_sum text);
insert into public.casino_home default values on conflict do nothing;
alter table public.casino_home enable row level security;
revoke all on public.casino_home from public, anon, authenticated;

create table if not exists public.casino_mirror_state (tbl text primary key, sums jsonb not null default '{}');
alter table public.casino_mirror_state enable row level security;
revoke all on public.casino_mirror_state from public, anon, authenticated;

-- Football's copy of the balances (the Bowl Mania tiebreak), while the casino is somewhere else.
create table if not exists public.casino_balances (user_id uuid primary key, balance bigint not null, at timestamptz not null default now());
alter table public.casino_balances enable row level security;
revoke all on public.casino_balances from public, anon, authenticated;

-- ---------- the switch
create or replace function public.casino_home_set(p_here boolean) returns text
language plpgsql security definer set search_path = public as $$
declare h casino_home; r record; saved jsonb; n int := 0;
begin
  select * into h from casino_home for update;
  if h.here = p_here then return 'no change: here = ' || h.here; end if;
  if p_here then
    for r in select g->>'f' as f, g->>'r' as who from jsonb_array_elements(h.grants) g loop
      continue when to_regprocedure(r.f) is null;
      execute format('grant execute on function %s to %s', r.f, case when r.who = 'public' then 'public' else quote_ident(r.who) end);
      n := n + 1;
    end loop;
    update casino_home set here = true, moved_at = now(), sent_sum = null where id;
    return 'the casino is here: ' || n || ' grants back';
  end if;
  -- what stays callable: the link itself, and football's own score job, which hands the bowl situation in
  select coalesce(jsonb_agg(jsonb_build_object('f', p.oid::regprocedure::text, 'r', coalesce(g.rolname, 'public')) order by p.proname), '[]') into saved
    from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a left join pg_roles g on g.oid = a.grantee
   where p.pronamespace = 'public'::regnamespace and p.proname like 'casino\_%' and p.prokind = 'f' and a.privilege_type = 'EXECUTE'
     and (a.grantee = 0 or g.rolname in ('anon', 'authenticated', 'service_role'))
     and p.proname not in ('casino_mirror_put', 'casino_balances_put', 'casino_bowl_now_put');
  for r in select g->>'f' as f, g->>'r' as who from jsonb_array_elements(saved) g loop
    execute format('revoke execute on function %s from %s', r.f, case when r.who = 'public' then 'public' else quote_ident(r.who) end);
    n := n + 1;
  end loop;
  if h.part = 'football' then
    insert into casino_balances (user_id, balance) select user_id, balance from casino_wallets
      on conflict (user_id) do update set balance = excluded.balance, at = now();
  end if;
  update casino_mirror_state set sums = '{}' where true;
  update casino_home set here = false, moved_at = now(), grants = saved, sent_id = null, sent_sum = null where id;
  return 'the casino is not here: ' || n || ' grants put away';
end $$;
revoke all on function public.casino_home_set(boolean) from public, anon, authenticated, service_role;

create or replace function public.casino_home_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not (select here from casino_home) then
    raise exception 'casino: Picky''s casino moved. Refresh the page.' using errcode = 'P0001', hint = 'casino_moved';
  end if;
  return null;
end $$;
revoke all on function public.casino_home_guard() from public, anon, authenticated;
drop trigger if exists casino_home_guard on public.casino_wallets;
create trigger casino_home_guard before insert or update on public.casino_wallets for each statement execute function public.casino_home_guard();
drop trigger if exists casino_home_guard on public.casino_ledger;
create trigger casino_home_guard before insert or update on public.casino_ledger for each statement execute function public.casino_home_guard();

-- ---------- the link: a random shared word (Vault 'casino_link_token' in both), so neither database holds the other's admin key
create or replace function public.casino_link_ok(p_token text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare t text;
begin
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''casino_link_token''' into t;
  return length(t) >= 40 and sha256(convert_to(t, 'UTF8')) = sha256(convert_to(coalesce(p_token, ''), 'UTF8'));
exception when others then return false;
end $$;
revoke all on function public.casino_link_ok(text) from public, anon, authenticated, service_role;

create or replace function public.casino_link_send(p_fn text, p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare h casino_home; t text; n bigint;
begin
  select * into h from casino_home;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''casino_link_token''' into t;
  if h.link_url is null or t is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 15000)' into n
    using h.link_url || '/rest/v1/rpc/' || p_fn, jsonb_build_object('p_token', t, 'p', p),
          jsonb_build_object('Content-Type', 'application/json', 'apikey', h.link_key, 'Authorization', 'Bearer ' || h.link_key);
  update casino_home set sent_id = n, sent_at = clock_timestamp() where id;
  return n;
end $$;
revoke all on function public.casino_link_send(text, jsonb) from public, anon, authenticated, service_role;

/* How the last message went: 'none', 'waiting' (up to a minute), 'ok' or 'lost'. */
create or replace function public.casino_link_last() returns text
language plpgsql security definer set search_path = public as $$
declare h casino_home; c int; found_it boolean;
begin
  select * into h from casino_home;
  if h.sent_id is null then return 'none'; end if;
  execute 'select status_code, true from net._http_response where id = $1' into c, found_it using h.sent_id;
  if c between 200 and 299 then return 'ok'; end if;
  if found_it is null and h.sent_at > clock_timestamp() - interval '45 seconds' then return 'waiting'; end if;
  return 'lost';
end $$;
revoke all on function public.casino_link_last() from public, anon, authenticated;

create or replace function public.casino_mirror_tables() returns text[] language sql immutable as
$$ select array['teams', 'all_games', 'playoffs', 'playoff_autopilot', 'reveal_overrides', 'bowlmania_games', 'casino_bowl_now', 'picks'] $$;
revoke all on function public.casino_mirror_tables() from public, anon, authenticated;
create or replace function public.casino_mirror_pk(p_tbl text) returns text[] language sql stable set search_path = public as $$
  select array_agg(a.attname::text order by k.n) from pg_index i cross join lateral unnest(i.indkey::int2[]) with ordinality k(att, n)
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.att where i.indrelid = to_regclass('public.' || quote_ident(p_tbl)) and i.indisprimary $$;
revoke all on function public.casino_mirror_pk(text) from public, anon, authenticated;

-- Football -> casino: the rows that changed since the last message. Runs inside the minute tick and right after a live score
-- read, so it's never a moment of its own. A message that didn't arrive: everything goes again.
create or replace function public.casino_mirror_tick() returns text
language plpgsql security definer set search_path = public as $$
declare h casino_home; t text; pk text; now_sums jsonb; was jsonb; ch jsonb; gone jsonb; msg jsonb := '{}'; last text;
begin
  select * into h from casino_home;
  if h.part <> 'football' or h.here or h.link_url is null then return 'off'; end if;
  if not pg_try_advisory_xact_lock(hashtext('casino_mirror')) then return 'busy'; end if;
  last := casino_link_last();
  if last = 'waiting' then return last; end if;
  if last = 'lost' then update casino_mirror_state set sums = '{}' where true; end if;
  foreach t in array casino_mirror_tables() loop
    continue when casino_mirror_pk(t) is null;
    select string_agg(format('x.%I', c), ', ') into pk from unnest(casino_mirror_pk(t)) c;
    insert into casino_mirror_state (tbl) values (t) on conflict do nothing;
    select sums into was from casino_mirror_state where tbl = t;
    execute format('select coalesce(jsonb_object_agg(k, s), ''{}''), coalesce(jsonb_agg(r) filter (where ($1->>k) is distinct from s), ''[]'')
      from (select jsonb_build_array(%s)::text as k, md5(to_jsonb(x)::text) as s, to_jsonb(x) as r from public.%I x) q', pk, t) into now_sums, ch using was;
    select coalesce(jsonb_agg(k::jsonb), '[]') into gone from jsonb_object_keys(was) k where not now_sums ? k;
    if last in ('lost', 'none') then   -- the other side may hold rows we never told it about: send the full list of keys too
      msg := msg || jsonb_build_object(t, jsonb_build_object('rows', ch, 'all', (select coalesce(jsonb_agg(k::jsonb), '[]') from jsonb_object_keys(now_sums) k)));
    elsif ch <> '[]' or gone <> '[]' then
      msg := msg || jsonb_build_object(t, jsonb_build_object('rows', ch, 'gone', gone));
    end if;
    update casino_mirror_state set sums = now_sums where tbl = t;
  end loop;
  if msg = '{}' then return 'same'; end if;
  perform casino_link_send('casino_mirror_put', msg);
  return 'sent ' || (select string_agg(e.key || ' ' || jsonb_array_length(e.value->'rows'), ', ') from jsonb_each(msg) e);
end $$;
revoke all on function public.casino_mirror_tick() from public, anon, authenticated;

create or replace function public.casino_mirror_put(p_token text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public set statement_timeout = '15s' as $$
declare t text; pk text; pkx text; cols text; sets text; n int; done jsonb := '{}'; names text[] := casino_mirror_tables();
begin
  if not casino_link_ok(p_token) or (select part from casino_home) <> 'casino' then
    raise exception 'no' using errcode = '42501';
  end if;
  for i in reverse cardinality(names)..1 loop
    t := names[i];
    continue when not p ? t or casino_mirror_pk(t) is null;
    select string_agg(format('x.%I', c), ', ') into pkx from unnest(casino_mirror_pk(t)) c;
    if p->t ? 'all' then
      execute format('delete from public.%I x where not $1 @> jsonb_build_array(jsonb_build_array(%s))', t, pkx) using p->t->'all';
    elsif jsonb_array_length(p->t->'gone') > 0 then
      execute format('delete from public.%I x where $1 @> jsonb_build_array(jsonb_build_array(%s))', t, pkx) using p->t->'gone';
    end if;
  end loop;
  -- a new member's login has to exist before the team that points at it
  insert into auth.users (id) select distinct (r->>'user_id')::uuid from jsonb_array_elements(p #> '{teams,rows}') r
    where r->>'user_id' is not null on conflict do nothing;
  foreach t in array names loop
    continue when not p ? t or casino_mirror_pk(t) is null;
    select string_agg(quote_ident(c), ', ') into pk from unnest(casino_mirror_pk(t)) c;
    select string_agg(quote_ident(attname), ', ' order by attnum),
           string_agg(format('%1$I = excluded.%1$I', attname), ', ' order by attnum) filter (where not attname::text = any (casino_mirror_pk(t)))
      into cols, sets from pg_attribute where attrelid = to_regclass('public.' || quote_ident(t)) and attnum > 0 and not attisdropped and attgenerated = '';
    execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict (%s) %s',
      t, cols, cols, t, pk, case when sets is null then 'do nothing' else 'do update set ' || sets end) using p->t->'rows';
    get diagnostics n = row_count;
    done := done || jsonb_build_object(t, n);
  end loop;
  return done;
end $$;
revoke all on function public.casino_mirror_put(text, jsonb) from public, authenticated;
grant execute on function public.casino_mirror_put(text, jsonb) to anon;   -- the shared word is the lock

-- Casino -> football: the balances, for the Bowl Mania tiebreak. Every 5 minutes, on the minute, and only when one changed.
create or replace function public.casino_balances_tick() returns text
language plpgsql security definer set search_path = public as $$
declare h casino_home; b jsonb; s text; last text;
begin
  select * into h from casino_home;
  if h.part <> 'casino' or not h.here or h.link_url is null then return 'off'; end if;
  select coalesce(jsonb_object_agg(user_id, balance), '{}') into b from casino_wallets;
  s := md5(b::text); last := casino_link_last();
  if last = 'waiting' or (last = 'ok' and s = h.sent_sum) then return 'same'; end if;
  perform casino_link_send('casino_balances_put', b);
  update casino_home set sent_sum = s where id;
  return 'sent';
end $$;
revoke all on function public.casino_balances_tick() from public, anon, authenticated;

create or replace function public.casino_balances_put(p_token text, p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not casino_link_ok(p_token) or (select part from casino_home) <> 'football' then
    raise exception 'no' using errcode = '42501';
  end if;
  insert into casino_balances (user_id, balance) select key::uuid, value::bigint from jsonb_each_text(p)
    on conflict (user_id) do update set balance = excluded.balance, at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.casino_balances_put(text, jsonb) from public, authenticated;
grant execute on function public.casino_balances_put(text, jsonb) to anon;

/* Somebody's Picky Bucks, for football's own functions: the wallet, or football's copy when the casino is elsewhere. */
create or replace function public.casino_balance_of(p_uid uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select case when (select part = 'football' and not here from casino_home)
              then (select balance from casino_balances where user_id = p_uid)
              else (select balance from casino_wallets where user_id = p_uid) end $$;
revoke all on function public.casino_balance_of(uuid) from public, anon, authenticated;

-- The bowl situation comes from football's score job, right after the scores: that's when the casino hears about both.
create or replace function public.casino_bowl_now_put(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.casino_bowl_now (game_id, away_abbr, home_abbr, down, last_play, seen_at)
  select b.game_id,
         case when f.flip then e #>> '{home,abbr}' else e #>> '{away,abbr}' end,
         case when f.flip then e #>> '{away,abbr}' else e #>> '{home,abbr}' end,
         left(nullif(btrim(e->>'down'), ''), 60), left(nullif(btrim(e->>'play'), ''), 300), clock_timestamp()
    from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e
    join public.bowlmania_games b on b.game_id::text = e->>'id'
    join public.all_games a on a."GameId" = b.game_id
    cross join lateral (select coalesce(a.home_espn_id::text = e #>> '{away,id}', false) as flip) f
  on conflict (game_id) do update set away_abbr = excluded.away_abbr, home_abbr = excluded.home_abbr,
    down = excluded.down, last_play = excluded.last_play, seen_at = excluded.seen_at;
  get diagnostics n = row_count;
  begin perform public.casino_mirror_tick(); exception when others then raise warning 'casino mirror: %', sqlerrm; end;
  return n;
end $$;

-- The casino's own minute, in its own database (football's is cron_minute_tick).
create or replace procedure public.casino_minute_tick() language plpgsql as $$
declare step text; cmd text; errs text[] := '{}';
begin
  if not (select here from public.casino_home) then return; end if;
  foreach step in array array['casino-promo-wager-settle', 'casino-sports-settle', 'casino-title', 'casino-sports-feed', 'casino-balances'] loop
    continue when step = 'casino-balances' and extract(minute from now())::int % 5 <> 0;
    cmd := null;
    if step = 'casino-balances' then cmd := 'select public.casino_balances_tick()';
    else select j.command into cmd from cron.job j where j.jobname = step and not j.active; end if;
    continue when cmd is null;
    begin execute cmd; exception when others then errs := errs || (step || ': ' || sqlerrm); end;
    commit;
  end loop;
  if cardinality(errs) > 0 then raise exception 'casino-minute-tick: %', array_to_string(errs, ' | '); end if;
end $$;
revoke all on procedure public.casino_minute_tick() from public, anon, authenticated;
