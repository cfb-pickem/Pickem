#!/bin/zsh
# Bowl Mania SQL tests on a throwaway local Postgres. Never touches production.
#   tools/bowlmania/run.sh          # every tools/bowlmania/sql/*.test.sql
#   tools/bowlmania/run.sh locks    # only sql/locks.test.sql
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
tests=($here/sql/${1:-*}.test.sql(N))
fail=0; n=0
for t in $tests; do
  db=t_$((++n))
  $PGBIN/createdb -h $data -p $port -U postgres $db
  P=($PGBIN/psql -h $data -p $port -U postgres -d $db -v ON_ERROR_STOP=1 -q -tA)
  $P -f $root/tools/casino/mirror.sql >/dev/null
  for m in $migs; do $P -f $m >/dev/null; done
  $P -f $here/mirror.sql >/dev/null
  for m in $mig/*_bowlmania*.sql(N); do $P -f $m >/dev/null; done
  if out=$($P -f $t 2>&1); then
    echo "PASS ${t:t}"; [[ -n $VERBOSE ]] && print -r -- "$out"
  else
    echo "FAIL ${t:t}"; print -r -- "$out" | tail -20; fail=1
  fi
done
exit $fail
