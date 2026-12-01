#!/bin/zsh
# Tiebreaker lock/reveal (supabase/migrations/20261201120000_tiebreakers_lock_at_their_own_kickoff.sql)
# on a throwaway local Postgres. Never touches production.
#   brew install postgresql@17   (once)
#   tools/tiebreaker-lock/run.sh
# Loads ../playoff-picks/mirror.sql (prod's real picks policies, triggers and
# helper functions, with the OLD picks_open_for_game), runs test.sql against
# it (the new-rule checks are expected to FAIL there), applies the migration,
# and runs test.sql again (everything must pass).
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/tb-lock-pg.XXXXXX)
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p 54333 -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
P=($PGBIN/psql -h $data -p 54333 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -tA)
$P -f $root/tools/playoff-picks/mirror.sql >/dev/null
echo "== before the migration (old week gate: the new-rule checks should fail)"
$P -v ON_ERROR_STOP=0 -f $here/test.sql 2>&1 | grep -E "ERROR|NOTICE|FAIL|passed" | sed 's/^psql:[^ ]* //' || true
$P -f $root/supabase/migrations/20261201120000_tiebreakers_lock_at_their_own_kickoff.sql
echo "== after the migration"
$P -f $here/test.sql 2>&1 | grep -E "ERROR|NOTICE|FAIL|passed" | sed 's/^psql:[^ ]* //'
