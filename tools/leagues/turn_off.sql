-- Multi-league turn-off, the database half: league 1 readable by anyone and claimable again (as before), no new
-- leagues.
-- Existing leagues and their rows stay. supabase db query --linked --yes -f tools/leagues/turn_off.sql
update public.leagues
   set public_read = true, settings = jsonb_set(settings, '{features,claim_teams}', 'true'::jsonb), updated_at = now()
 where id = 1;
update public.site_flags set enabled = false where name = 'leagues_self_serve';
