-- Multi-league turn-on, the database half (docs/multi-league.md "Turning it on"). Run once, after the six
-- *_leagues*.sql migrations are in and the site/Picky halves are ready to flip:
--   supabase db query --linked --yes -f tools/leagues/turn_on.sql
-- It changes two switches and refuses if something would break:
--   * league 1 becomes members-only (Charlie, 2026-12-12: every league is private, league 1 included), and new
--     members join it by invite link like every other league: the claim-a-team / create-your-own-team flow is
--     switched off for it (otherwise anyone who signed up could make themselves a member);
--   * anyone with a confirmed email can start a league through the create-league edge function (Turnstile).
-- Undo: tools/leagues/turn_off.sql.
do $$
declare bad text;
begin
  select string_agg(kind || ': ' || name, '; ') into bad from public.league_unscoped();
  if bad is not null then
    raise exception 'turn_on: run "select public.league_rescope()" first (%)', bad;
  end if;
  -- Picky reads league 1 as his own account (his exhibition team makes him a member); without it he'd go blind
  if not exists (select 1 from public.teams where league_id = 1 and is_exhibition and user_id is not null) then
    raise exception 'turn_on: Picky''s account has no league-1 team, so a private league 1 would hide it from him';
  end if;
  update public.leagues
     set public_read = false,
         settings = jsonb_set(settings, '{features,claim_teams}', 'false'::jsonb),
         updated_at = now()
   where id = 1;
  update public.site_flags set enabled = true where name = 'leagues_self_serve';
  raise notice 'turn_on: league 1 is members-only and joins by invite; league creation is open (edge function create-league)';
end $$;
