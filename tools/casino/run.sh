#!/bin/zsh
# Casino SQL tests on a throwaway local Postgres. Never touches production.
#   brew install postgresql@17   (once)
#   tools/casino/run.sh            # all casino migrations + every tools/casino/sql/*.test.sql
#   tools/casino/run.sh slots 'race*'   # only those files (migrations still all applied)
# A test file fails by raising an exception (psql ON_ERROR_STOP). Each file runs in
# its own copy of a freshly migrated database, so tests can't lean on each other's rows,
# and JOBS (default 4) of them run side by side.
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d ${CASINO_TMP:-/tmp}/casino-pg.XXXXXX)
port=$((55400 + RANDOM % 500))
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p $port -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
migs=($mig/*_picky_loser_casino.sql(N) $mig/*_casino_*.sql(N) $mig/*_tiebreaker_blackjack_off_in_playoffs.sql(N) $mig/*_login_pass.sql(N))
tests=(); for a in ${@:-'*'}; do tests+=($here/sql/${~a}.test.sql(N)); done
(( $#tests )) || { echo "no such test: $*"; exit 1; }
P=($PGBIN/psql -h $data -p $port -U postgres -v ON_ERROR_STOP=1 -q -tA)
$PGBIN/createdb -h $data -p $port -U postgres tpl
$P -d tpl -f $here/mirror.sql >/dev/null
for m in $migs; do $P -d tpl -f $m >/dev/null; done
# each file: its own copy of that database, JOBS at a time; results print in file order
one() {
  local t=$1 out t0=$SECONDS
  $PGBIN/createdb -h $data -p $port -U postgres -T tpl $2
  if out=$($P -d $2 -f $t 2>&1); then print -r -- "PASS ${t:t} $((SECONDS - t0))s"; [[ -n $VERBOSE ]] && print -r -- "$out"
  else print -r -- "FAIL ${t:t} $((SECONDS - t0))s"; print -r -- "$out" | tail -20; touch $data/failed; fi
  $PGBIN/dropdb -h $data -p $port -U postgres $2 2>/dev/null || true     # 60 copies are over a gigabyte
}
n=0
for t in $tests; do
  while (( ${#jobstates} >= ${JOBS:-4} )); do sleep 0.1; done
  n=$((n+1)); one $t t_$n > $data/out.$n &
done
wait
for ((i=1;i<=n;i++)); do cat $data/out.$i; done
[[ ! -e $data/failed ]]
