#!/bin/zsh
# Apply every casino migration to the local stack and refresh /tmp/casino-site.
set -e
root=${0:A:h:h:h:h}
for f in $root/supabase/migrations/*_picky_loser_casino.sql(N) $root/supabase/migrations/*_casino_*.sql(N) $root/supabase/migrations/*_tiebreaker_blackjack_off_in_playoffs.sql(N); do
  PGPASSWORD=postgres psql -h 127.0.0.1 -p 57622 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f $f >/dev/null
  echo "applied ${f:t}"
done
st=$(supabase status -o json --workdir /tmp/casino-local 2>/dev/null)
api=$(print -r -- $st | python3 -c "import json,sys;print(json.load(sys.stdin)['API_URL'])")
anon=$(print -r -- $st | python3 -c "import json,sys;print(json.load(sys.stdin)['ANON_KEY'])")
$root/tools/casino/e2e/local-site.sh $api $anon
