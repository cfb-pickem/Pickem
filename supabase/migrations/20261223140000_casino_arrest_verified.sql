-- The arrested player's own scene waits for a person (Charlie, 2026-12-23: "block his bot first" so it's really him
-- who sees it). Additive and re-runnable: create or replace only. No DROP / DELETE / TRUNCATE.
--
--   * casino_arrest(): for the player in it, until he has watched it, the scene needs a human pass (the door's: this
--     login, this browser) from the last pass_minutes. Without one it answers the door's own 'human_check', so the page
--     shows the check and then asks again. It waits for him with no end date (two weeks for everybody else).
--   * casino_arrest_seen(): his own view is refused without that pass. A view row of his = a person watched it, which
--     is what Picky's one line to the group goes by (server/casino_arrest.py).
--   * casino_door(): with the pass but the scene not watched, a bet is refused with the hint 'arrest'; the page plays
--     the scene and the bet goes in after it.
-- Door off (tools/casino/door.sh off): he isn't checked, sees no scene and plays like everybody; it keeps waiting.
-- Everybody else: exactly as before. Undoing the arrest ends all of it.

create or replace function public.casino_arrest_due(p_uid uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select max(a.id) from public.casino_arrests a
   where a.user_id = p_uid and a.undone_at is null
     and not exists (select 1 from public.casino_arrest_views s where s.arrest_id = a.id and s.user_id = p_uid)
$$;
-- A human passed on this login and browser lately ('*' = a test account, as in casino_door).
create or replace function public.casino_human_ok(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.casino_human h join public.casino_door_cfg c on c.id
                  where h.user_id = p_uid
                    and ((h.session_id = '*' and h.verified_at > now() - interval '1 day')
                      or (h.session_id = public.casino_door_session() and h.agent = md5(public.casino_door_agent())
                          and h.verified_at > now() - make_interval(mins => c.pass_minutes))))
$$;
revoke execute on function public.casino_arrest_due(uuid), public.casino_human_ok(uuid) from public, anon, authenticated;

create or replace function public.casino_arrest() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); due bigint; c public.casino_door_cfg;
begin
  if not public.casino_allowed(public.casino_standing(u)) then return null; end if;
  due := public.casino_arrest_due(u);
  if due is not null and not public.casino_human_ok(u) then
    select * into c from public.casino_door_cfg where id;
    if not (coalesce(c.enabled, false) or u = any (coalesce(c.trial_users, '{}'))) then return null; end if;
    raise exception 'casino: Picky needs to see you''re human first. Refresh the page and play again.'
      using errcode = 'P0001', hint = 'human_check', detail = coalesce(c.sitekey, '');
  end if;
  return (select jsonb_build_object('id', a.id, 'name', a.name, 'is_me', a.user_id = u, 'seized', a.seized,
      'was_lord', a.was_lord, 'charges', a.charges, 'at', a.arrested_at,
      'seen', exists (select 1 from public.casino_arrest_views s where s.arrest_id = a.id and s.user_id = u))
    from public.casino_arrests a
   where a.undone_at is null and (a.arrested_at > now() - interval '14 days' or a.id = due)
   order by coalesce(a.id = due, false) desc, a.id desc limit 1);
end $$;

create or replace function public.casino_arrest_seen(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := public.casino_require_loser();
begin
  if exists (select 1 from public.casino_arrests where id = p_id and user_id = u) and not public.casino_human_ok(u) then
    raise exception 'casino: Picky only counts it if you watched it yourself.' using errcode = 'P0001', hint = 'no_pass';
  end if;
  insert into public.casino_arrest_views (arrest_id, user_id)
  select a.id, u from public.casino_arrests a where a.id = p_id
  on conflict do nothing;
end $$;

-- As 20261223040000, plus the last check.
create or replace function public.casino_door(p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  path text := coalesce(current_setting('request.path', true), '');
  fn text; c public.casino_door_cfg; ua text; sid text; h public.casino_human; need boolean := false;
begin
  if path = '' then return; end if;
  -- An allow list of what is NOT checked: an RPC nobody listed (or an oddly spelled path) gets the check.
  fn := substring(path from '([^/]+)/?$');
  if fn ~ '_state$' or fn in ('casino_bowls', 'casino_bowl_enter', 'casino_feed', 'casino_here', 'casino_history',
      'casino_table_diamonds', 'casino_daily', 'casino_nye', 'casino_offers', 'casino_offer_clock', 'casino_offer_open',
      'casino_offer_optout', 'casino_lord_seen', 'casino_diamond_seen', 'casino_vip_seen', 'casino_vip_back',
      'casino_arrest_seen', 'casino_room', 'casino_sit', 'casino_leave', 'casino_join_request', 'casino_join_answer',
      'casino_join_cancel', 'casino_holdem_stand', 'casino_race_cancel', 'casino_craps_take_down', 'casino_vpx_collect') then
    return;
  end if;
  select * into c from public.casino_door_cfg where id;
  if not (coalesce(c.enabled, false) or p_uid = any (coalesce(c.trial_users, '{}'))) then return; end if;
  if exists (select 1 from public.casino_human where user_id = p_uid and session_id = '*'
                and verified_at > now() - interval '1 day') then return; end if;

  ua := public.casino_door_agent();
  if ua = '' or ua ~* c.bad_agents then
    raise exception 'casino: No bots on the floor. Picky checks IDs at the door.' using errcode = 'P0001', hint = 'bot';
  end if;
  sid := public.casino_door_session();
  select * into h from public.casino_human where user_id = p_uid and session_id = sid for update;
  need := h.user_id is null or h.agent <> md5(ua) or h.verified_at < now() - interval '1 day';

  -- Chips going down. A hand already dealt can always be finished on the pass that started it.
  if not need and fn ~ '(_bet2?|_spin|_roll|_deal|_buyin|_solo)$' then
    need := h.verified_at < now() - make_interval(mins => c.pass_minutes)
      or exists (select 1 from public.casino_human o where o.user_id = p_uid and o.session_id not in (sid, '*')
                    and o.last_stake_at > greatest(h.verified_at, now() - make_interval(secs => c.two_places_secs)))
      or h.stakes >= c.pass_bets;
    if not need then
      if h.last_stake_at is not null and now() < h.last_stake_at + make_interval(secs => c.min_gap_ms / 1000.0) then
        raise exception 'casino: Easy. One bet at a time.' using errcode = 'P0001', hint = 'slow';
      end if;
      update public.casino_human set last_stake_at = now(), stakes = stakes + 1 where user_id = p_uid and session_id = sid;
    end if;
  end if;
  if need then
    raise exception 'casino: Picky needs to see you''re human first. Refresh the page and play again.'
      using errcode = 'P0001', hint = 'human_check', detail = coalesce(c.sitekey, '');
  end if;
  -- Caught with a bot and hasn't watched his own scene yet: that comes before any chips (js/casino/shell.js plays it).
  if public.casino_arrest_due(p_uid) is not null then
    raise exception 'casino: Some fellas in the back want a word with you first. Refresh the page.'
      using errcode = 'P0001', hint = 'arrest';
  end if;
end $$;
