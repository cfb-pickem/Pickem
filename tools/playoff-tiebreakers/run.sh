#!/bin/zsh
# Army-Navy / Celebration Bowl classification + waiting_on privacy in playoff_compute
# (supabase/migrations/20261205030000_army_navy_not_a_conference_title_game.sql)
# on a throwaway local Postgres. Never touches production.
#   brew install postgresql@17   (once)
#   tools/playoff-tiebreakers/run.sh
# Builds the playoff tables from ../playoff-autopilot/bootstrap.sql + the live playoff_compute
# migrations, runs test.sql (the new checks are expected to FAIL there), applies the migration,
# and runs test.sql again (everything must pass).
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/po-tb-pg.XXXXXX)
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p 54336 -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
P=($PGBIN/psql -h $data -p 54336 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -tA)
$P -f $root/tools/playoff-autopilot/bootstrap.sql >/dev/null
$P -f $mig/20261116120000_playoff_autopilot.sql >/dev/null 2>&1
$P -f $mig/20261123190000_last_pool_week_per_season.sql >/dev/null 2>&1
echo "== before the migration (Army-Navy counted as a CCG, pending picks compared: should fail)"
$P -v ON_ERROR_STOP=0 -f $here/test.sql 2>&1 | grep -E "ERROR|FAIL|passed" | sed 's/^psql:[^ ]* //' || true
$P -f $mig/20261205030000_army_navy_not_a_conference_title_game.sql >/dev/null
echo "== after the migration"
$P -f $here/test.sql 2>&1 | grep -E "ERROR|FAIL|passed" | sed 's/^psql:[^ ]* //'
