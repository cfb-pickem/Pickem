#!/bin/zsh
# pick_progress() (supabase/migrations/20261205050000_pick_progress.sql) on a throwaway local Postgres.
#   tools/pick-progress/run.sh
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/pick-progress-pg.XXXXXX)
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p 54338 -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
P=($PGBIN/psql -h $data -p 54338 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -tA)
$P -f $root/tools/playoff-picks/mirror.sql >/dev/null
$P -f $mig/20261205050000_pick_progress.sql >/dev/null
$P -f $here/test.sql 2>&1 | grep -E "ERROR|NOTICE|FAIL|passed" | sed 's/^psql:[^ ]* //'
