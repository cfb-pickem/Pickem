#!/bin/zsh
# Pick reveal gate (supabase/migrations/20261205020000_picks_hidden_until_site_reveal.sql)
# on a throwaway local Postgres. Never touches production.
#   brew install postgresql@17   (once)
#   tools/reveal-gate/run.sh
# Builds prod's picks policies from ../playoff-picks/mirror.sql plus the migrations
# since (tiebreaker lock, reveal_overrides), runs test.sql against that (the
# reveal checks are expected to FAIL there: picks open at the DB lock), applies
# the new migration, and runs test.sql again (everything must pass).
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/reveal-gate-pg.XXXXXX)
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p 54335 -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
P=($PGBIN/psql -h $data -p 54335 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -tA)
$P -f $root/tools/playoff-picks/mirror.sql >/dev/null
$P -f $mig/20261201120000_tiebreakers_lock_at_their_own_kickoff.sql >/dev/null
$P -f $mig/20261204233000_commissioner_reveal_now.sql >/dev/null
$P -f $here/setup.sql >/dev/null
echo "== before the migration (picks open at the DB lock: the reveal checks should fail)"
$P -v ON_ERROR_STOP=0 -f $here/test.sql 2>&1 | grep -E "ERROR|NOTICE|FAIL|passed" | sed 's/^psql:[^ ]* //' || true
$P -f $mig/20261205020000_picks_hidden_until_site_reveal.sql >/dev/null
echo "== after the migration"
$P -f $here/test.sql 2>&1 | grep -E "ERROR|NOTICE|FAIL|passed" | sed 's/^psql:[^ ]* //'
