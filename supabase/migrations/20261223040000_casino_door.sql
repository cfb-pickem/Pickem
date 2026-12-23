-- The door: bot checks on every casino game (Charlie, 2026-12-22: "add bot verification guards").
-- Additive and re-runnable: create if not exists / create or replace only. No DROP / DELETE / TRUNCATE.
--
-- Every game RPC already calls casino_require_loser() first, so the check lives there and no game changes.
-- casino_door(uid) looks at which RPC the request is for:
--   * looking (state polls, the feed, leaving a table, cashing out): never checked;
--   * everything else (a bet, a spin, a card, a chest, a reload): the request must not come from a declared
--     bot or script, and THIS LOGIN (the session in the token, on this browser) must hold a human pass;
--   * putting chips down also checks the pace and re-checks a pass that is old, used up, or in use while the
--     same account is betting from another login.
-- A pass comes only from casino_human_verify(token): Cloudflare Turnstile (free), checked by Postgres with
-- Cloudflare. It belongs to one login on one browser, so a person's pass never covers a bot signed in as them.
--
-- Ships OFF. Switch: tools/casino/door.sh on | off | status (casino_door_cfg.enabled). A call with no
-- request.path (cron, psql, Picky's own jobs) is never checked, and Picky's reads don't come through here.

create table if not exists public.casino_door_cfg (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  trial_users uuid[] not null default '{}',      -- checked even while it's off (testing in the dark)
  sitekey text,                                  -- Turnstile's public key
  hosts text[],                                  -- pages a pass may come from; null = any (local tests)
  pass_minutes int not null default 120,
  pass_bets int not null default 500,
  two_places_secs int not null default 180,
  min_gap_ms int not null default 450,
  bad_agents text not null default
    'claude|anthropic|openai|chatgpt|gptbot|perplexity|headless|phantomjs|puppeteer|playwright|selenium|webdriver|python|aiohttp|httpx|curl/|wget/|node|undici|axios|okhttp|go-http|java/|ruby|libwww|postman|insomnia|scrapy|crawler|spider|\mbot\M|[a-z]bot/',
  updated_at timestamptz not null default now()
);
insert into public.casino_door_cfg (id) values (true) on conflict (id) do nothing;
alter table public.casino_door_cfg enable row level security;
revoke all on public.casino_door_cfg from public, anon, authenticated;

create table if not exists public.casino_human (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id text not null,                      -- the login ('*' = a test account, set by the service key)
  agent text not null,                           -- md5 of the browser's user agent
  how text not null default 'turnstile',
  verified_at timestamptz not null default now(),
  last_stake_at timestamptz,
  stakes int not null default 0,                 -- bets since the pass
  primary key (user_id, session_id)
);
alter table public.casino_human enable row level security;
revoke all on public.casino_human from public, anon, authenticated;

create or replace function public.casino_door_agent() returns text
language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'user-agent', '')
$$;
create or replace function public.casino_door_session() returns text
language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'session_id', '')
$$;
revoke execute on function public.casino_door_agent(), public.casino_door_session() from public, anon, authenticated;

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
end $$;
revoke execute on function public.casino_door(uuid) from public, anon, authenticated;

-- The gate every game RPC calls first (20261212100000): the same rules, plus the door. Volatile now: the door
-- keeps the time of the last bet.
create or replace function public.casino_require_loser()
returns uuid
language plpgsql volatile security definer set search_path = public
as $$
declare u uuid := auth.uid(); s text;
begin
  s := public.casino_standing(u);
  if s = 'signed_out' then raise exception 'casino: sign in first' using errcode = 'P0001'; end if;
  if not public.casino_allowed(s) then raise exception 'casino: league members only' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.casino_wallets where user_id = u) then
    raise exception 'casino: no wallet yet' using errcode = 'P0001';
  end if;
  perform public.casino_door(u);
  return u;
end $$;
revoke execute on function public.casino_require_loser() from public, anon, authenticated;

-- The pass itself (internal): this login, this browser.
create or replace function public.casino_human_grant(p_uid uuid, p_session text, p_agent text, p_how text default 'turnstile')
returns void language sql security definer set search_path = public as $$
  insert into public.casino_human (user_id, session_id, agent, how, verified_at)
  values (p_uid, p_session, md5(p_agent), p_how, now())
  on conflict (user_id, session_id) do update set agent = excluded.agent, how = excluded.how, verified_at = now(), stakes = 0
$$;
revoke execute on function public.casino_human_grant(uuid, text, text, text) from public, anon, authenticated;

-- The page's Turnstile token -> a pass. The secret lives in Supabase Vault (casino_turnstile_secret).
create or replace function public.casino_human_verify(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); c public.casino_door_cfg; ua text := public.casino_door_agent(); sec text; j jsonb;
begin
  if not public.casino_allowed(public.casino_standing(u)) then
    raise exception 'casino: league members only' using errcode = 'P0001';
  end if;
  select * into c from public.casino_door_cfg where id;
  if ua = '' or ua ~* c.bad_agents then
    raise exception 'casino: No bots on the floor. Picky checks IDs at the door.' using errcode = 'P0001', hint = 'bot';
  end if;
  if coalesce(p_token, '') = '' or length(p_token) > 2048 then
    raise exception 'casino: That check didn''t finish. Try again.' using errcode = 'P0001';
  end if;
  begin
    select decrypted_secret into strict sec from vault.decrypted_secrets where name = 'casino_turnstile_secret';
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '4000');
    select content::jsonb into strict j from extensions.http_post(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      'secret=' || extensions.urlencode(sec::varchar) || '&response=' || extensions.urlencode(p_token::varchar),
      'application/x-www-form-urlencoded');
  exception when others then
    raise warning 'casino_human_verify: %', sqlerrm;
    raise exception 'casino: The ID scanner is down. Try again in a minute.' using errcode = 'P0001';
  end;
  if not coalesce((j->>'success')::boolean, false)
     or (c.hosts is not null and not (coalesce(j->>'hostname', '') = any (c.hosts))) then
    raise exception 'casino: Picky isn''t convinced you''re human. Try again.'
      using errcode = 'P0001', detail = coalesce(j->>'error-codes', '');
  end if;
  perform public.casino_human_grant(u, public.casino_door_session(), ua);
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.casino_human_verify(text) from public, anon;
grant execute on function public.casino_human_verify(text) to authenticated;
