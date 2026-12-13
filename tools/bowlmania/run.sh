#!/bin/zsh
# Bowl Mania SQL tests on a throwaway local Postgres. Never touches production.
#   tools/bowlmania/run.sh          # every tools/bowlmania/sql/*.test.sql
#   tools/bowlmania/run.sh locks    # only sql/locks.test.sql
#   VERBOSE=1 tools/bowlmania/run.sh tools/bowlmania/e2e/ats-fixture.sql   # one file, print its output
# Each file gets a fresh database: casino mirror + casino migrations + bowlmania mirror
# + the bowlmania migration(s). A test fails by raising (ON_ERROR_STOP).
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/bowlmania-pg.XXXXXX)
port=$((55900 + RANDOM % 500))
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p $port -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
migs=($mig/*_picky_loser_casino.sql(N) $mig/*_casino_*.sql(N) $mig/*_tiebreaker_blackjack_off_in_playoffs.sql(N))
pool=($mig/20260822010000_line_locks_tuesday.sql $mig/20260825140000_half_point_lines.sql
      $mig/20261202190000_orient_espn_numbers_to_our_home.sql $mig/20261201120000_tiebreakers_lock_at_their_own_kickoff.sql
      $mig/20261204233000_commissioner_reveal_now.sql $mig/20261205020000_picks_hidden_until_site_reveal.sql)
tests=($here/sql/${1:-*}.test.sql(N))
[[ -f $1 ]] && tests=($1)   # or one SQL file by path (e2e/ats-fixture.sql)
fail=0; n=0
for t in $tests; do
  db=t_$((++n))
  $PGBIN/createdb -h $data -p $port -U postgres $db
  P=($PGBIN/psql -h $data -p $port -U postgres -d $db -v ON_ERROR_STOP=1 -q -tA)
  $P -f $root/tools/casino/mirror.sql >/dev/null
  for m in $migs; do $P -f $m >/dev/null; done
  $P -f $here/mirror.sql >/dev/null
  # The main pool's line lock, half-point rule, line sync, pick lock and reveal: the real files.
  for m in $pool; do $P -f $m >/dev/null; done
  for m in $mig/*_bowlmania*.sql(N); do $P -f $m >/dev/null; done
  if out=$($P -f $t 2>&1); then
    echo "PASS ${t:t}"; [[ -n $VERBOSE ]] && print -r -- "$out"
  else
    echo "FAIL ${t:t}"; print -r -- "$out" | tail -20; fail=1
  fi
done
exit $fail
