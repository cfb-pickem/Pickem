-- Report a bug: a player says what broke, the bug desk on the Mac (tools/bugs/) checks it, and a real, new bug pays
-- its first reporter exactly 20,000 through the normal ledger. docs/casino.md, "Report a bug".
-- The page can only send a report and read back its own; every decision is a service-role call, and the amount, the
-- "once per bug" and the "first in line" live here, not in the program that calls it.
-- Safe to run twice. Tests: tools/casino/run.sh bugs

create table if not exists public.casino_bug_cfg (
  id boolean primary key default true check (id),
  enabled boolean not null default true,        -- the whole feature: the form, the checks, the fixes
  autofix boolean not null default true,        -- only the fixing: off = bugs are still checked and paid
  player_day int not null default 3,            -- reports per player in 24 hours (1 after a run of bad ones)
  house_day int not null default 40,            -- reports from everybody in 24 hours
  checks_day int not null default 8,            -- reports checked per Chicago day; the rest wait their turn
  fixes_day int not null default 4,             -- fixes started per Chicago day
  updated_at timestamptz not null default now());
insert into public.casino_bug_cfg (id) values (true) on conflict do nothing;

create table if not exists public.casino_bug_reports (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  body text not null, context jsonb not null default '{}', evidence jsonb not null default '[]', shot text,
  status text not null default 'received' check (status in ('received', 'checking', 'confirmed', 'closed')),
  reason text, bug_id bigint,
  tries int not null default 0, not_before timestamptz, started_at timestamptz,
  created_at timestamptz not null default now(), closed_at timestamptz);
create index if not exists casino_bug_reports_user_idx on public.casino_bug_reports (user_id, id desc);
create index if not exists casino_bug_reports_open_idx on public.casino_bug_reports (id) where status in ('received', 'checking');

-- One row per distinct bug, reported or already known. 'held' = real, but a person fixes it.
create table if not exists public.casino_bugs (
  id bigint generated always as identity primary key,
  title text not null, area text not null, protected boolean not null default false,
  state text not null default 'confirmed' check (state in ('confirmed', 'fixing', 'fixed', 'held', 'failed', 'known')),
  detail jsonb not null default '{}', commit text, report_id bigint references public.casino_bug_reports on delete set null,
  fix_tries int not null default 0,
  created_at timestamptz not null default now(), fix_started_at timestamptz, fixed_at timestamptz);

create table if not exists public.casino_bug_rewards (
  bug_id bigint primary key references public.casino_bugs,
  report_id bigint not null unique references public.casino_bug_reports on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  amount bigint not null check (amount = 20000), paid_at timestamptz not null default now());
create unique index if not exists casino_ledger_bug_once on public.casino_ledger ((note->>'bug')) where game = 'bug';

alter table public.casino_bug_cfg enable row level security;
alter table public.casino_bug_reports enable row level security;
alter table public.casino_bugs enable row level security;
alter table public.casino_bug_rewards enable row level security;
revoke all on public.casino_bug_cfg, public.casino_bug_reports, public.casino_bugs, public.casino_bug_rewards from public, anon, authenticated;

-- ---------- the player's side ----------

-- How many more reports this player can send right now.
create or replace function public.casino_bug_left(p_uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when not c.enabled then 0
    when (select count(*) from casino_bug_reports r where r.created_at > now() - interval '24 hours') >= c.house_day then 0
    else greatest(0, case when (select count(*) >= 4 and bool_and(x.bug_id is null and x.reason is distinct from 'couldnt_check') from (
           select r.bug_id, r.reason from casino_bug_reports r where r.user_id = p_uid and r.status in ('closed', 'confirmed')
              and r.created_at > now() - interval '14 days' order by r.id desc limit 4) x) then 1 else c.player_day end
      - (select count(*) from casino_bug_reports r where r.user_id = p_uid and r.created_at > now() - interval '24 hours'))::int end
  from casino_bug_cfg c where c.id;
$$;

create or replace function public.casino_bug_mine() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null or not public.casino_allowed(public.casino_standing(u)) then
    return jsonb_build_object('open', false, 'left', 0, 'reports', '[]'::jsonb);
  end if;
  return jsonb_build_object('open', (select enabled from casino_bug_cfg where id), 'left', public.casino_bug_left(u), 'reward', 20000,
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'at', r.created_at, 'text', left(r.body, 160), 'game', r.context->>'game',
        'status', case when r.status = 'confirmed' and b.state = 'fixed' then 'fixed' else r.status end,
        'reason', r.reason, 'paid', w.amount,
        'held', r.status = 'confirmed' and b.state in ('held', 'failed')) order by r.id desc)
      from (select * from casino_bug_reports where user_id = u order by id desc limit 10) r
      left join casino_bugs b on b.id = r.bug_id left join casino_bug_rewards w on w.report_id = r.id), '[]'::jsonb));
end $$;

create or replace function public.casino_bug_report(p_text text, p_context jsonb default '{}', p_shot text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); t text; c jsonb; e jsonb;
begin
  if u is null or not public.casino_allowed(public.casino_standing(u)) then
    raise exception 'casino: league members only' using errcode = 'P0001';
  end if;
  if not (select enabled from casino_bug_cfg where id) then
    raise exception 'casino: Bug reports are closed right now. Try again later.' using errcode = 'P0001';
  end if;
  t := btrim(regexp_replace(coalesce(p_text, ''), '[\x01-\x08\x0b-\x1f\x7f]', ' ', 'g'));
  if length(t) < 10 then raise exception 'casino: Say a little more about what went wrong.' using errcode = 'P0001'; end if;
  if length(t) > 1000 then raise exception 'casino: Keep it under 1,000 characters.' using errcode = 'P0001'; end if;
  if p_shot is not null and (length(p_shot) > 700000 or p_shot !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$') then
    raise exception 'casino: That picture didn''t go through. Send it without one.' using errcode = 'P0001';
  end if;
  -- one at a time per player: a double tap can't get past the limits
  perform pg_advisory_xact_lock(hashtext('casino_bug'), hashtext(u::text));
  if exists (select 1 from casino_bug_reports r where r.user_id = u and lower(r.body) = lower(t) and r.created_at > now() - interval '7 days') then
    raise exception 'casino: You already sent that one. It''s in your list.' using errcode = 'P0001';
  end if;
  if exists (select 1 from casino_bug_reports r where r.user_id = u and r.created_at > now() - interval '30 seconds') then
    raise exception 'casino: Give it a few seconds between reports.' using errcode = 'P0001';
  end if;
  if public.casino_bug_left(u) < 1 then
    raise exception 'casino: That''s all the reports for today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  -- only these keys, only short text
  if jsonb_typeof(p_context) = 'object' then
    select jsonb_object_agg(k, left(p_context->>k, 80)) into c
      from unnest(array['page', 'game', 'room', 'version', 'browser', 'screen']) k where jsonb_typeof(p_context->k) in ('string', 'number');
    if jsonb_typeof(p_context->'errors') = 'array' then
      select jsonb_agg(left(x #>> '{}', 200)) into e from (select x from jsonb_array_elements(p_context->'errors') x limit 6) q;
      c := coalesce(c, '{}') || jsonb_build_object('errors', coalesce(e, '[]'));
    end if;
  end if;
  -- what the ledger says about this player's own last plays, so the check doesn't rest on the story
  select jsonb_agg(jsonb_build_object('at', l.created_at, 'game', l.game, 'delta', l.delta, 'balance_after', l.balance_after, 'note', l.note) order by l.id desc) into e
    from (select * from casino_ledger where user_id = u and created_at > now() - interval '6 hours' order by id desc limit 15) l;
  perform public.casino_enter();   -- a reward needs a wallet; does nothing for somebody who has one
  insert into casino_bug_reports (user_id, body, context, evidence, shot) values (u, t, coalesce(c, '{}'), coalesce(e, '[]'), p_shot);
  return public.casino_bug_mine();
end $$;

-- ---------- the bug desk's side (service role only) ----------

-- The next report in line, first come first served. The desk checks one at a time, so one that is still 'checking' when
-- it asks again was cut off (a restart): it goes again, and after three tries it closes itself. Null = nothing to do.
create or replace function public.casino_bug_next() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c casino_bug_cfg; r casino_bug_reports; today timestamptz := date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago';
begin
  select * into c from casino_bug_cfg where id for update;
  if not c.enabled then return null; end if;
  loop
    select * into r from casino_bug_reports where status in ('received', 'checking') order by id limit 1 for update;
    if r.id is null or r.not_before > now() then return null; end if;
    exit when r.tries < 3;
    update casino_bug_reports set status = 'closed', reason = 'couldnt_check', closed_at = now(), shot = null where id = r.id;
  end loop;
  if r.started_at is null and (select count(*) from casino_bug_reports where started_at >= today) >= c.checks_day then return null; end if;
  update casino_bug_reports set status = 'checking', tries = tries + 1, not_before = null,
    started_at = coalesce(started_at, now()) where id = r.id returning * into r;
  return to_jsonb(r) - 'user_id';
end $$;

-- Back in line without using up a try (Claude's limit, no disk, no network).
create or replace function public.casino_bug_wait(p_id bigint, p_until timestamptz) returns void
language sql security definer set search_path = public as $$
  update casino_bug_reports set status = 'received', tries = greatest(0, tries - 1), not_before = least(p_until, now() + interval '8 days')
   where id = p_id and status = 'checking';
$$;

create or replace function public.casino_bug_close(p_id bigint, p_reason text, p_bug bigint default null) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_reason not in ('works_as_designed', 'bad_luck', 'feature_request', 'couldnt_reproduce', 'needs_detail', 'duplicate',
      'already_fixed', 'not_a_report', 'own_doing', 'couldnt_check') then raise exception 'no such reason'; end if;
  update casino_bug_reports set status = 'closed', reason = p_reason, bug_id = p_bug, closed_at = now(), shot = null where id = p_id and status = 'checking';
  return found;
end $$;

-- A real, new bug: write it down and pay its first reporter. The only way a reward is ever paid.
-- Asked twice, it answers the same and pays nothing more.
create or replace function public.casino_bug_confirm(p_id bigint, p_title text, p_area text, p_protected boolean, p_detail jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r casino_bug_reports; b bigint;
begin
  select * into r from casino_bug_reports where id = p_id for update;
  if r.id is null then raise exception 'no such report'; end if;
  if r.status = 'confirmed' then return jsonb_build_object('bug', r.bug_id, 'paid', false); end if;
  if r.status <> 'checking' then raise exception 'report % is %', p_id, r.status; end if;
  if exists (select 1 from casino_bug_reports x where x.id < p_id and x.status in ('received', 'checking')) then
    raise exception 'an earlier report is still waiting';
  end if;
  insert into casino_bugs (title, area, protected, state, detail, report_id)
    values (left(p_title, 100), left(p_area, 40), p_protected, case when p_protected then 'held' else 'confirmed' end, coalesce(p_detail, '{}'), p_id)
    returning id into b;
  insert into casino_bug_rewards (bug_id, report_id, user_id, amount) values (b, p_id, r.user_id, 20000);
  perform public.casino_apply(r.user_id, 'bug', 20000, jsonb_build_object('bug', b, 'report', p_id));
  update casino_bug_reports set status = 'confirmed', bug_id = b, closed_at = now(), shot = null where id = p_id;
  return jsonb_build_object('bug', b, 'paid', true);
end $$;

-- The next confirmed bug to fix (a fix a crash cut off comes first), if fixing is on and today's count isn't used up.
create or replace function public.casino_bug_todo() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c casino_bug_cfg; b casino_bugs; today timestamptz := date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago';
begin
  select * into c from casino_bug_cfg where id for update;
  if not (c.enabled and c.autofix) then return null; end if;
  select * into b from casino_bugs where state in ('fixing', 'confirmed') and not protected order by state = 'fixing' desc, id limit 1 for update;
  if b.id is null then return null; end if;
  if b.state = 'confirmed' then
    if (select count(*) from casino_bugs where fix_started_at >= today) >= c.fixes_day then return null; end if;
  end if;
  update casino_bugs set state = 'fixing', fix_tries = fix_tries + 1, fix_started_at = coalesce(fix_started_at, now()) where id = b.id returning * into b;
  return to_jsonb(b);
end $$;

-- Set to 'fixing' again = it had to wait (Claude's limit, disk, another deploy); that doesn't use up a try.
create or replace function public.casino_bug_set(p_bug bigint, p_state text, p_commit text default null, p_detail jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  update casino_bugs set state = p_state, commit = coalesce(p_commit, commit), detail = detail || coalesce(p_detail, '{}'),
    fix_tries = greatest(0, fix_tries - (p_state = 'fixing')::int), fixed_at = case when p_state = 'fixed' then coalesce(fixed_at, now()) end where id = p_bug;
$$;

-- Bugs we know about before anybody reports them. They never pay.
create or replace function public.casino_bug_known(p_title text, p_area text, p_detail jsonb default '{}') returns bigint
language sql security definer set search_path = public as $$
  insert into casino_bugs (title, area, state, detail) values (left(p_title, 100), left(p_area, 40), 'known', coalesce(p_detail, '{}')) returning id;
$$;

-- A real bug that lets somebody take chips: turn off just that part, with the switch it already has. Open bets go on.
create or replace function public.casino_bug_switch_off(p_what text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  case p_what
    when 'sportsbook' then update casino_sports_cfg set enabled = false where id;
    when 'sports_live' then update casino_sports_cfg set live_enabled = false where id;
    when 'cash_out' then update casino_cash_cfg set enabled = false where id;
    when 'markets' then update casino_mkt_cfg set enabled = false where id;
    when 'promos' then update casino_promo_cfg set killed = true, killed_at = now(), killed_by = 'bug desk' where id;
    else return false;
  end case;
  return true;
end $$;

create or replace function public.casino_bug_health() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('reports open', c.enabled, 'fixing on', c.autofix,
    'waiting', (select count(*) from casino_bug_reports where status in ('received', 'checking')),
    'oldest waiting (hours)', (select round(extract(epoch from now() - min(created_at)) / 3600, 1) from casino_bug_reports where status in ('received', 'checking')),
    'reports ever', (select count(*) from casino_bug_reports), 'paid', (select count(*) from casino_bug_rewards),
    'bugs', (select jsonb_object_agg(state, n) from (select state, count(*) n from casino_bugs group by state) q))
  from casino_bug_cfg c where c.id;
$$;

-- The floor feed names who cashed what: a reward stays between the player and Picky (copied from 20261213160000, one line added).
create or replace function public.casino_feed()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', public.casino_name(l.user_id), 'game', l.game,
                                        'delta', l.delta, 'at', l.created_at,
                                        'kind', case when l.game = 'promo' and l.note->>'kind' = 'nye' then 'nye' end)
                     order by l.id desc)
      from (select * from public.casino_ledger c
             where c.game in ('welcome', 'broke')
                -- a big payout (stake included) that actually won something. Hold'em
                -- credits are cash-outs of a stack, not wins, so they stay off the
                -- feed; refunds (a changed race bet) and pushes are not wins either.
                or (c.delta >= 1000 and c.game <> 'holdem'
                    and c.game <> 'bug'
                    and not coalesce(c.note->>'refund' = 'true', false)
                    and public.casino_feed_net(c) > 0)
             order by c.id desc limit 15) l), '[]'::jsonb);
end $$;

do $$ declare f text; begin
  foreach f in array array['casino_bug_left(uuid)', 'casino_bug_mine()', 'casino_bug_report(text, jsonb, text)', 'casino_bug_next()',
      'casino_bug_wait(bigint, timestamptz)', 'casino_bug_close(bigint, text, bigint)', 'casino_bug_confirm(bigint, text, text, boolean, jsonb)', 'casino_bug_todo()',
      'casino_bug_set(bigint, text, text, jsonb)', 'casino_bug_known(text, text, jsonb)', 'casino_bug_switch_off(text)', 'casino_bug_health()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to %s', f,
      case when f in ('casino_bug_mine()', 'casino_bug_report(text, jsonb, text)') then 'authenticated' else 'service_role' end);
  end loop;
end $$;
