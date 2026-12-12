// /js/supabaseClient.js
// supabase-js is bundled locally (js/vendor/supabase.js, built by `npm run vendor`)
// rather than loaded from esm.sh. The CDN version resolved into a 17-request
// serial dependency chain that delayed the first database query by ~1.3s.
import { createClient } from './vendor/supabase.js';
import { LEAGUES_ON, scopeClient, leagueFetch } from './league.js';

// scopeClient + leagueFetch: multi-league (js/league.js): the league filter and the x-league-id header on every
// request. Both are no-ops while multi-league is off (no options at all are passed then).
export const supabase = scopeClient(createClient(
  'https://vopdioszofwdkwnujtiq.supabase.co',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZvcGRpb3N6b2Z3ZGt3bnVqdGlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjE1ODI2MjksImV4cCI6MjA3NzE1ODYyOX0.cD2nNYMEUUOHWQlQC0-lxGZ3s1HVQhWEX_FmgzSsZYw',
  LEAGUES_ON ? { global: { fetch: leagueFetch() } } : undefined
));
