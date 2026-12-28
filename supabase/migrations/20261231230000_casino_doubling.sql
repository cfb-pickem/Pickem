-- Doubling the bet after every loss (Charlie, 2026-12-28: "Have security warn and toss people out if they are clearly doing a sequence where they
-- double the bet every time they lose"). docs/casino.md, "Picky's security desk". Additive and re-runnable; nothing is dropped or deleted.
-- What counts as clear is worked out by the desk on the Mac and is not in this repo. Here: its own switch, what the desk may read for it, and the
-- order of things, held by the server whatever the desk says: a warning first, read by the player, then a time-out only for bets made after that.
-- Ships off: tools/casino/security.sh doubling-on.
set local lock_timeout = '5s';
alter table public.casino_security_cfg add column if not exists doubling boolean not null default false,
  add column if not exists doubling_since timestamptz;      -- nothing from before this is ever judged or shown

-- Off (or off and on again): its warnings and time-outs are over at once. Every other rule always counts.
create or replace function public.casino_case_counts(p_rule text, p_at timestamptz) returns boolean language sql stable security definer set search_path = public as $$
  select p_rule <> 'double' or exists (select 1 from casino_security_cfg where id and doubling and p_at >= doubling_since) $$;
revoke all on function public.casino_case_counts(text, timestamptz) from public, anon, authenticated;
grant execute on function public.casino_case_counts(text, timestamptz) to service_role;

-- As 20261231000000, plus the paragraph about doubling.
create or replace function public.casino_case_open(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c casino_security_cfg; k casino_cases; u uuid := (p->>'uid')::uuid; want text := coalesce(p->>'want', 'watch'); st text; at_ timestamptz := coalesce((p->>'happened_at')::timestamptz, now());
        voided boolean := false; shuffled boolean := false;
begin
  select * into c from casino_security_cfg where id;
  if not c.detect then return jsonb_build_object('off', true); end if;
  if not (select here from casino_home) then return jsonb_build_object('off', true); end if;
  perform pg_advisory_xact_lock(hashtext('casino_case'));
  select * into k from casino_cases where key = p->>'key';
  if k.id is not null then return jsonb_build_object('id', k.id, 'status', k.status, 'already', true); end if;
  if u is not null and (casino_security_test(u) and not coalesce((p->>'test')::boolean, false) or not exists (select 1 from casino_wallets where user_id = u)) then
    return jsonb_build_object('skipped', 'not a player'); end if;
  st := case want when 'ask' then 'waiting' when 'auto' then 'live' else 'watch' end;
  if st = 'live' then
    if coalesce((p->>'take')::bigint, 0) > 0 then raise exception 'chips are only taken on a yes: want = ask'; end if;
    -- by itself only with the switch on, only for what happened since, and one at a time: a second one inside 12 hours is written down
    if u is null or not c.punish or c.punish_since is null or at_ < c.punish_since
       or exists (select 1 from casino_cases where user_id = u and status = 'live' and minutes > 0 and coalesce((p->>'minutes')::int, 0) > 0
                    and (until is null or until > now() - interval '12 hours')) then st := 'watch'; end if;
    -- doubling after losses: its own switch, one warning at a time, and no time-out unless he had read a warning before the first bet it is about
    if p->>'rule' = 'double' and (not c.doubling or c.doubling_since is null or at_ < c.doubling_since
       or case when coalesce((p->>'minutes')::int, 0) > 0
            then not exists (select 1 from casino_cases where user_id = u and rule = 'double' and status = 'live' and minutes = 0 and seen_at < at_ and seen_at > now() - interval '1 day')
            else exists (select 1 from casino_cases where user_id = u and rule = 'double' and status = 'live' and minutes = 0 and seen_at is null and created_at >= c.doubling_since) end) then st := 'watch'; end if;
  end if;
  insert into casino_cases (key, user_id, name, rule, evidence, happened_at, status, scene, told, minutes, badge_hours, take, ticket_id)
  values (p->>'key', u, case when u is not null then casino_name(u) end, p->>'rule', coalesce(p->'evidence', '{}'), at_, st, coalesce(p->>'scene', 'talk'), coalesce(p->'told', '{}'),
          coalesce((p->>'minutes')::int, 0), coalesce((p->>'badge_hours')::int, 0), coalesce((p->>'take')::bigint, 0), (p->>'ticket')::bigint)
  returning * into k;
  if st = 'live' then
    if k.ticket_id is not null then voided := casino_security_void(k.ticket_id); end if;
    if p ? 'table' then shuffled := casino_security_shuffle((p->>'table')::bigint); end if;
    update casino_cases set evidence = evidence || jsonb_build_object('voided', voided, 'shuffled', shuffled) where id = k.id and (k.ticket_id is not null or p ? 'table');
  end if;
  return jsonb_build_object('id', k.id, 'status', st, 'name', k.name, 'voided', voided, 'shuffled', shuffled);
end $$;
revoke all on function public.casino_case_open(jsonb) from public, anon, authenticated;
grant execute on function public.casino_case_open(jsonb) to service_role;

-- As 20261231000000, but a warning about doubling waits at the next bet too, so whoever plays on has read it. A hand already dealt is finished.
create or replace function public.casino_case_gate(p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare fn text := substring(coalesce(current_setting('request.path', true), '') from '([^/]+)/?$'); k casino_cases;
begin
  if fn is null or fn !~ '(_bet2?|_spin|_roll|_deal|_buyin|_solo)$' or fn in ('casino_escape_spin', 'casino_promo_spin', 'casino_offer_roulette_spin', 'casino_ten_bet') then return; end if;
  select * into k from casino_cases where user_id = p_uid and status = 'live' and (minutes > 0 or scene = 'warn') and (until is null or until > now()) and casino_case_counts(rule, created_at) order by (minutes > 0) desc, id limit 1;
  if k.id is null or not (select punish from casino_security_cfg where id)
     or exists (select 1 from casino_promo_offers where user_id = p_uid and settled_at is null and wager_until > now()) then return; end if;
  raise exception 'casino: %', case when k.minutes = 0 then 'Picky stopped that bet. No chips moved.'
    when k.until is null then 'Picky wants a word with you first. Refresh the page.'
    else 'You''re sitting this one out. Back at the tables in ' || greatest(1, ceil(extract(epoch from k.until - now()) / 60))::int || ' min.' end using errcode = 'P0001', hint = 'backroom';
end $$;
revoke all on function public.casino_case_gate(uuid) from public, anon, authenticated;

-- As 20261231000000, with the switch.
create or replace function public.casino_backroom(p_seen bigint default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare u uuid := auth.uid(); k casino_cases; on_ boolean := (select punish from casino_security_cfg where id);
begin
  if u is null or not on_ then return jsonb_build_object('on', false); end if;
  if p_seen is not null then
    update casino_cases set seen_at = now(), until = now() + make_interval(mins => minutes), badge_until = now() + make_interval(hours => badge_hours)
     where id = p_seen and user_id = u and status = 'live' and seen_at is null;
  end if;
  select * into k from casino_cases where user_id = u and status = 'live' and (until is null or until > now()) and casino_case_counts(rule, created_at) order by (minutes > 0) desc, id limit 1;
  return jsonb_build_object('on', true, 'now', now(),
    'case', case when k.id is not null then jsonb_build_object('id', k.id, 'scene', k.scene, 'told', k.told, 'minutes', k.minutes, 'badge_hours', k.badge_hours,
      'taken', k.taken, 'seen', k.seen_at is not null, 'until', k.until, 'name', k.name) end,
    'watched', (select coalesce(jsonb_agg(distinct t.team_id), '[]') from casino_cases c join teams t on t.user_id = c.user_id and not coalesce(t.is_exhibition, false)
                 where c.status = 'live' and c.badge_until > now() and casino_case_counts(c.rule, c.created_at)));
end $$;
revoke all on function public.casino_backroom(bigint) from public, anon;
grant execute on function public.casino_backroom(bigint) to authenticated;

-- The desk's quick look, once a minute while somebody plays: the rounds since the last look, with the first bet of each. A blackjack hand's first
-- bet is its ledger row: doubling down, splits, insurance and side bets are not in it. Bonus bets have a table of their own and never show up here.
-- No p.after: only where the log ends now.
create or replace function public.casino_security_bets(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c casino_security_cfg; a bigint := (p->>'after')::bigint; since timestamptz; rs jsonb;
begin
  select * into c from casino_security_cfg where id;
  if not c.detect or not c.punish or not c.doubling or c.doubling_since is null or not (select here from casino_home) then return jsonb_build_object('on', false); end if;
  since := greatest(c.doubling_since, c.punish_since);
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'user_id', r.user_id, 'game', r.game, 'bet', r.bet, 'payout', r.payout, 'created_at', r.created_at,
      'open', case when r.game = 'blackjack' then -l.delta - coalesce((r.summary #>> '{side,pp,amount}')::bigint, 0) - coalesce((r.summary #>> '{side,t3,amount}')::bigint, 0) end,
      'open_at', l.created_at, 'craps', case when r.game = 'craps' then r.summary->'results' end) order by r.id), '[]') into rs
    from (select * from casino_results where id > a and created_at > greatest(since, now() - interval '1 hour') order by id limit 3000) r
    left join lateral (select x.delta, x.created_at from casino_ledger x where r.game = 'blackjack' and x.user_id = r.user_id and x.game = 'blackjack' and x.note->>'kind' = 'bet'
                        and x.created_at <= r.created_at order by x.id desc limit 1) l on true;
  return jsonb_build_object('on', true, 'now', now(), 'since', since, 'end', (select coalesce(max(id), 0) from casino_results), 'rounds', rs,
    'players', (select coalesce(jsonb_object_agg(u, casino_name(u)), '{}') from (select distinct (x->>'user_id')::uuid u from jsonb_array_elements(rs) x) y where not casino_security_test(u)),
    'warned', (select coalesce(jsonb_object_agg(user_id, jsonb_build_object('id', id, 'seen_at', seen_at)), '{}') from (select distinct on (user_id) user_id, id, seen_at from casino_cases
                 where rule = 'double' and status = 'live' and minutes = 0 and created_at >= c.doubling_since order by user_id, id desc) w),
    'out', (select coalesce(jsonb_object_agg(user_id, u), '{}') from (select user_id, max(coalesce(until, now())) u from casino_cases
              where status = 'live' and minutes > 0 and coalesce(until, now()) > now() - interval '1 day' group by user_id) o),
    'stopped', exists (select 1 from casino_cases where rule = 'double' and status in ('denied', 'undone') and coalesce(undone_at, decided_at) >= c.doubling_since
                 and not coalesce((evidence->>'test')::boolean, false)));
end $$;
revoke all on function public.casino_security_bets(jsonb) from public, anon, authenticated;
grant execute on function public.casino_security_bets(jsonb) to service_role;
