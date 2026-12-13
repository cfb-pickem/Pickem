#!/bin/zsh
# Bowl Mania e2e stack: a SECOND local Supabase (workdir /tmp/bowlmania-local, API :58621,
# PG :58622) so the casino jobs' stack (/tmp/casino-local) is never touched.
#   supabase start --workdir /tmp/bowlmania-local   (config.toml = casino-local's with 5762x -> 5862x)
#   tools/bowlmania/e2e/local-setup.sh              # schema + migrations + site copy at /tmp/bowlmania-site
set -e
root=${0:A:h:h:h:h}; mig=$root/supabase/migrations
PG=${BM_PG:-postgresql://postgres:postgres@127.0.0.1:58622/postgres}
P=(psql $PG -v ON_ERROR_STOP=1 -q)
$P -f ${0:A:h}/local-mirror.sql >/dev/null
pool=($mig/20260822010000_line_locks_tuesday.sql $mig/20260825140000_half_point_lines.sql
      $mig/20261202190000_orient_espn_numbers_to_our_home.sql $mig/20261201120000_tiebreakers_lock_at_their_own_kickoff.sql
      $mig/20261204233000_commissioner_reveal_now.sql $mig/20261205020000_picks_hidden_until_site_reveal.sql)
for f in $mig/*_picky_loser_casino.sql(N) $mig/*_casino_*.sql(N) $mig/*_tiebreaker_blackjack_off_in_playoffs.sql(N) $pool $mig/*_bowlmania*.sql(N); do
  $P -f $f >/dev/null 2>&1 || { echo "FAILED ${f:t}"; $P -f $f 2>&1 | tail -3; exit 1; }
done
echo "migrations applied"
st=$(supabase status -o json --workdir /tmp/bowlmania-local 2>/dev/null)
api=$(print -r -- $st | python3 -c "import json,sys;print(json.load(sys.stdin)['API_URL'])")
anon=$(print -r -- $st | python3 -c "import json,sys;print(json.load(sys.stdin)['ANON_KEY'])")
$root/tools/casino/e2e/local-site.sh $api $anon /tmp/bowlmania-site
