-- Multi-league, part 3 of 6: what the site calls to make and run a league.
--
--   create_league_for(user, name, slug, team_name)   start a league for a user (SERVICE ROLE ONLY: the site calls
--                                                 the create-league edge function, which checks Cloudflare
--                                                 Turnstile and the user's session, then calls this)
--   create_league_invite(league, max_uses, days) the commissioner gets a join code
--   revoke_league_invite(code)
--   invite_preview(code)                          the join page shows which league a code is for
--   join_league(code, team_name)                  a signed-in user joins with a code and gets a team
--   update_league(league, patch)                  the commissioner edits name / rules / payouts / settings
--                                                 (features and privacy stay as they are: every league is private)
--   league_set_pick(team, game, pick)             the commissioner fixes one pick in their league
--   my_leagues()                                  the switcher: every league you're in
--   league_pick_progress / league_submission_status
--                                                 pick_progress / submission_status for one league
--
-- Who may create a league (Charlie, 2026-12-12: "as long as bots can't do it, anybody can"): any signed-in user
-- with a confirmed email, not an anonymous session, through the edge function (Turnstile), within the limits in
-- create_league_for: 1 new league per account per day, 3 leagues run per account, 20 new leagues site-wide per day.
-- site_flags 'leagues_self_serve' is the kill switch (off here; turn_on.sql turns it on). League 1's commissioner
-- can always create one. League 1 keeps its claim-a-team flow: no invites into it.
-- All SECURITY DEFINER with explicit checks; nothing here deletes anything.

insert into public.site_flags (name, enabled, note)
values ('leagues_self_serve', false, 'true: any signed-in user can create a league (multi-league, 2026-12-12)')
on conflict (name) do nothing;

create or replace function public.create_league_for(p_user uuid, p_name text, p_slug text, p_team_name text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  u      auth.users%rowtype;
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_team text := btrim(coalesce(p_team_name, ''));
  v_id   bigint;
  v_tid  bigint;
begin
  select * into u from auth.users x where x.id = p_user;
  if not found then
    raise exception 'leagues: sign in first' using errcode = 'P0001';
  end if;
  if coalesce(u.is_anonymous, false) or u.email is null then
    raise exception 'leagues: sign in with your email first' using errcode = 'P0001';
  end if;
  if u.email_confirmed_at is null then
    raise exception 'leagues: confirm your email first (check your inbox)' using errcode = 'P0001';
  end if;
  if u.banned_until is not null and u.banned_until > now() then
    raise exception 'leagues: this account can''t start leagues' using errcode = 'P0001';
  end if;
  if not (exists (select 1 from public.teams t
                   where t.league_id = 1 and t.user_id = p_user and t.commissioner is true)
          or coalesce((select f.enabled from public.site_flags f where f.name = 'leagues_self_serve'), false)) then
    raise exception 'leagues: new leagues aren''t open yet' using errcode = 'P0001';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'
     or v_slug in ('main', 'new', 'join', 'admin', 'api', 'l', 'league', 'leagues', 'www', 'picky', 'casino') then
    raise exception 'leagues: pick a different address (3-40 letters, numbers or dashes)' using errcode = 'P0001';
  end if;
  if length(v_name) not between 2 and 60 then
    raise exception 'leagues: the league name needs 2-60 characters' using errcode = 'P0001';
  end if;
  if length(v_team) not between 2 and 40 then
    raise exception 'leagues: your team name needs 2-40 characters' using errcode = 'P0001';
  end if;

  -- rate limits, counted one creation at a time
  perform pg_advisory_xact_lock(hashtext('create_league_for'));
  if (select count(*) from public.leagues l
       where l.commissioner_user_id = p_user and l.created_at > now() - interval '1 day') >= 1 then
    raise exception 'leagues: one new league a day per account; try again tomorrow' using errcode = 'P0001';
  end if;
  if (select count(*) from public.leagues l where l.commissioner_user_id = p_user and l.id <> 1) >= 3 then
    raise exception 'leagues: you already run 3 leagues' using errcode = 'P0001';
  end if;
  if (select count(*) from public.leagues l where l.created_at > now() - interval '1 day') >= 20 then
    raise exception 'leagues: lots of new leagues today; try again tomorrow' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.leagues l where l.slug = v_slug) then
    raise exception 'leagues: that address is taken' using errcode = 'P0001';
  end if;

  -- same game as league 1: picks, slots, blackjack, playoffs and the casino. Teams come by invite, not by claiming;
  -- Picky plays in a league only when the operator gives him a team there.
  insert into public.leagues (slug, name, commissioner_user_id, public_read, settings)
  values (v_slug, v_name, p_user, false,
          jsonb_build_object('slate', 'shared',
                             'features', jsonb_build_object('claim_teams', false, 'slots', true, 'playoffs', true,
                                                            'blackjack', true, 'casino', true, 'picky_player', false)))
  returning id into v_id;

  insert into public.teams (team_name, league_id, user_id, commissioner, active)
  values (v_team, v_id, p_user, true, true)
  returning team_id into v_tid;

  insert into public.league_members (league_id, user_id, team_id, role)
  values (v_id, p_user, v_tid, 'commissioner');

  -- the league's own slots jackpot meter (league 1's is the row that was already there)
  insert into public.slots_jackpot (league_id, id) values (v_id, 1);

  return jsonb_build_object('id', v_id, 'slug', v_slug, 'team_id', v_tid);
end;
$$;

create or replace function public.create_league_invite(p_league_id bigint, p_max_uses integer default 50,
                                                       p_days integer default 30)
returns text
language plpgsql security definer
set search_path = public
as $$
declare v_code text;
begin
  if not public.is_league_commissioner(p_league_id) then
    raise exception 'leagues: only this league''s commissioner can invite' using errcode = 'P0001';
  end if;
  if public.league_feature(p_league_id, 'claim_teams') then
    raise exception 'leagues: this league adds members by claiming a team, not by invite' using errcode = 'P0001';
  end if;
  insert into public.league_invites (league_id, created_by, max_uses, expires_at)
  values (p_league_id, auth.uid(), greatest(1, least(coalesce(p_max_uses, 50), 500)),
          now() + make_interval(days => greatest(1, least(coalesce(p_days, 30), 365))))
  returning code into v_code;
  return v_code;
end;
$$;

create or replace function public.revoke_league_invite(p_code text)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare v_league bigint;
begin
  select i.league_id into v_league from public.league_invites i where i.code = p_code;
  if v_league is null or not public.is_league_commissioner(v_league) then
    raise exception 'leagues: no such invite' using errcode = 'P0001';
  end if;
  update public.league_invites set revoked = true where code = p_code;
  return true;
end;
$$;

create or replace function public.invite_preview(p_code text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select coalesce((
    select jsonb_build_object('league_id', l.id, 'slug', l.slug, 'name', l.name,
                              'valid', not i.revoked and i.expires_at > now() and i.uses < i.max_uses)
      from public.league_invites i join public.leagues l on l.id = i.league_id
     where i.code = btrim(p_code)), jsonb_build_object('valid', false));
$$;

create or replace function public.join_league(p_code text, p_team_name text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  u      uuid := auth.uid();
  v_team text := btrim(coalesce(p_team_name, ''));
  inv    public.league_invites%rowtype;
  v_slug text;
  v_tid  bigint;
  v_max  int;
begin
  if u is null or coalesce((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous')::boolean, false) then
    raise exception 'leagues: sign in first' using errcode = 'P0001';
  end if;
  select * into inv from public.league_invites i where i.code = btrim(coalesce(p_code, '')) for update;
  if not found or inv.revoked or inv.expires_at <= now() or inv.uses >= inv.max_uses then
    raise exception 'leagues: that invite code is expired or not valid' using errcode = 'P0001';
  end if;
  select l.slug, coalesce((l.settings ->> 'max_members')::int, 40) into v_slug, v_max
    from public.leagues l where l.id = inv.league_id;

  -- already in: hand back the team they have
  select m.team_id into v_tid from public.league_members m where m.league_id = inv.league_id and m.user_id = u;
  if found then
    return jsonb_build_object('league_id', inv.league_id, 'slug', v_slug, 'team_id', v_tid, 'already', true);
  end if;

  if length(v_team) not between 2 and 40 then
    raise exception 'leagues: your team name needs 2-40 characters' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.teams t where t.league_id = inv.league_id and lower(t.team_name) = lower(v_team)) then
    raise exception 'leagues: that team name is taken in this league' using errcode = 'P0001';
  end if;
  if (select count(*) from public.league_members m where m.league_id = inv.league_id and m.role <> 'bot') >= v_max then
    raise exception 'leagues: this league is full' using errcode = 'P0001';
  end if;

  insert into public.teams (team_name, league_id, user_id, commissioner, active)
  values (v_team, inv.league_id, u, false, true)
  returning team_id into v_tid;
  insert into public.league_members (league_id, user_id, team_id, role) values (inv.league_id, u, v_tid, 'member');
  update public.league_invites set uses = uses + 1 where code = inv.code;

  return jsonb_build_object('league_id', inv.league_id, 'slug', v_slug, 'team_id', v_tid, 'already', false);
end;
$$;

create or replace function public.update_league(p_league_id bigint, p_patch jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  p   jsonb := coalesce(p_patch, '{}'::jsonb);
  l   public.leagues%rowtype;
  bad text;
begin
  if not public.is_league_commissioner(p_league_id) then
    raise exception 'leagues: only this league''s commissioner can change it' using errcode = 'P0001';
  end if;
  select k into bad from jsonb_object_keys(p) k
   where k not in ('name', 'rules', 'payouts', 'settings') limit 1;
  if bad is not null then
    raise exception 'leagues: % can''t be changed here', bad using errcode = 'P0001';
  end if;
  if p ? 'name' and length(btrim(coalesce(p ->> 'name', ''))) not between 2 and 60 then
    raise exception 'leagues: the league name needs 2-60 characters' using errcode = 'P0001';
  end if;
  if (p ? 'rules' and jsonb_typeof(p -> 'rules') <> 'object')
     or (p ? 'payouts' and jsonb_typeof(p -> 'payouts') <> 'object')
     or (p ? 'settings' and jsonb_typeof(p -> 'settings') <> 'object') then
    raise exception 'leagues: rules, payouts and settings are objects' using errcode = 'P0001';
  end if;
  if octet_length(p::text) > 20000 then
    raise exception 'leagues: that''s too much text' using errcode = 'P0001';
  end if;

  update public.leagues x
     set name        = case when p ? 'name' then btrim(p ->> 'name') else x.name end,
         rules       = case when p ? 'rules' then p -> 'rules' else x.rules end,
         payouts     = case when p ? 'payouts' then p -> 'payouts' else x.payouts end,
         -- features are the operator's switch: keep the stored ones
         settings    = case when p ? 'settings'
                            then (p -> 'settings') - 'features'
                                 || jsonb_build_object('features', coalesce(x.settings -> 'features', '{}'::jsonb))
                            else x.settings end,
         updated_at  = now()
   where x.id = p_league_id
  returning * into l;
  return to_jsonb(l);
end;
$$;

-- a commissioner fixes one pick in their own league (leagues 2+: their commissioner can't see or edit others'
-- picks through the table, by design: hidden until lock for everyone, and the deadline is the deadline)
create or replace function public.league_set_pick(p_team_id bigint, p_game_id bigint, p_pick text)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare g public.all_games%rowtype; v_league bigint := public.team_league(p_team_id);
begin
  if v_league is null or not public.is_league_commissioner(v_league) then
    raise exception 'leagues: only this league''s commissioner can set a pick for another team' using errcode = 'P0001';
  end if;
  select * into g from public.all_games where "GameId" = p_game_id;
  if not found or not (coalesce(g.picked, false) or coalesce(g.tiebreaker, false)) then
    raise exception 'leagues: that game isn''t on the slate' using errcode = 'P0001';
  end if;
  if p_pick is not null and p_pick not in (g."Away", g."Home") then
    raise exception 'leagues: pick % or %', g."Away", g."Home" using errcode = 'P0001';
  end if;
  insert into public.picks (team_id, week, game_id, pick)
  values (p_team_id, g.week, p_game_id, p_pick)
  on conflict (team_id, game_id) do update set pick = excluded.pick;
  return true;
end;
$$;

create or replace function public.my_leagues()
returns table(league_id bigint, slug text, name text, role text, team_id bigint, team_name text, public_read boolean)
language sql stable security definer
set search_path = public
as $$
  select l.id, l.slug, l.name, m.role, m.team_id, t.team_name, l.public_read
    from public.league_members m
    join public.leagues l on l.id = m.league_id
    left join public.teams t on t.team_id = m.team_id
   where m.user_id = auth.uid() and m.role <> 'bot'
  union all
  select l.id, l.slug, l.name, case when t.commissioner then 'commissioner' else 'member' end,
         t.team_id, t.team_name, l.public_read
    from public.teams t
    join public.leagues l on l.id = t.league_id
   where t.user_id = auth.uid() and not t.is_exhibition
     and not exists (select 1 from public.league_members m
                      where m.league_id = t.league_id and m.user_id = auth.uid())
   order by 1;
$$;

-- pick_progress, for one league (same columns; nothing when the caller can't read that league)
create or replace function public.league_pick_progress(p_league_id bigint, p_season integer, p_week integer default null)
returns table(team_id bigint, team_name text, picked integer, total integer, first_missing_at timestamp)
language sql stable security definer
set search_path = public
as $$
  with scope as (
    select g."GameId" gid, (g."Start (CT)")::timestamp kick
      from public.all_games g
     where g.cfb_season = p_season
       and coalesce(g.picked, false)
       and not coalesce(g.tiebreaker, false)
       and case when p_week is null
                then g.week > 15
                     and g."Start (CT)" is not null
                     and (g."Start (CT)")::timestamp > (now() at time zone 'America/Chicago')
                else g.week = p_week end
  ), lt as (
    select t.* from public.teams t
     where t.league_id = p_league_id and public.league_readable(p_league_id)
  )
  select t.team_id,
         t.team_name,
         count(p.game_id)::int as picked,
         (select count(*) from scope)::int as total,
         min(s.kick) filter (where p.game_id is null) as first_missing_at
    from lt t
    cross join scope s
    left join public.picks p
      on p.team_id = t.team_id and p.game_id = s.gid
     and (p.by_slots or (p.pick is not null and btrim(p.pick) <> ''))
   group by t.team_id, t.team_name
  union all
  select t.team_id, t.team_name, 0, 0, null::timestamp
    from lt t
   where not exists (select 1 from scope)
   order by 2;
$$;

create or replace function public.league_submission_status(p_league_id bigint, p_season integer, p_week integer)
returns table(team_id bigint, team_name text, submitted boolean)
language sql stable security definer
set search_path = public
as $$
  select t.team_id,
         t.team_name,
         exists (
           select 1
             from public.picks p
             join public.all_games g on g."GameId" = p.game_id
            where p.team_id = t.team_id
              and g.cfb_season = p_season
              and g.week = p_week
              and coalesce(g.picked,false)
              and (p.by_slots
                   or (p.pick is not null and btrim(p.pick) <> ''))
         ) as submitted
    from public.teams t
   where t.league_id = p_league_id and public.league_readable(p_league_id)
   order by t.team_name;
$$;

grant execute on function public.create_league_invite(bigint, integer, integer),
  public.revoke_league_invite(text), public.join_league(text, text), public.update_league(bigint, jsonb),
  public.league_set_pick(bigint, bigint, text), public.my_leagues() to authenticated;
grant execute on function public.invite_preview(text), public.league_pick_progress(bigint, integer, integer),
  public.league_submission_status(bigint, integer, integer) to anon, authenticated;

-- league creation goes through the create-league edge function (Turnstile) only
revoke execute on function public.create_league_for(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_league_for(uuid, text, text, text) to service_role;
