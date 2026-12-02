#!/bin/zsh
# ESPN home/away orientation for the line + FPI syncs
# (supabase/migrations/20261202190000_orient_espn_numbers_to_our_home.sql)
# on a throwaway local Postgres. Never touches production or ESPN.
#   brew install postgresql@17   (once)
#   tools/espn-orientation/run.sh
# Loads the CURRENT sync_espn_lines / sync_espn_fpi migrations, runs test.sql
# (the pre-swap checks are expected to FAIL there), applies the new migration,
# and runs test.sql again (everything must pass).
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/espn-orient-pg.XXXXXX)
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p 54334 -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
P=($PGBIN/psql -h $data -p 54334 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -tA)
$P -f $here/setup.sql >/dev/null
$P -f $mig/20260822010000_line_locks_tuesday.sql >/dev/null
$P -f $mig/20260825170000_sync_espn_fpi.sql >/dev/null
fx=(-v pre_sb="$(cat $here/ucla_indiana_scoreboard_pre_swap.json)"
    -v post_sb="$(cat $here/ucla_indiana_scoreboard_post_swap.json)"
    -v pre_pred="$(cat $here/ucla_indiana_predictor_pre_swap.json)"
    -v post_pred="$(cat $here/ucla_indiana_predictor_post_swap.json)")
echo "== before the migration (the pre-swap checks should fail)"
$P $fx -f $here/test.sql | grep -E "PASS|FAIL|passed"
$P -f $mig/20261202190000_orient_espn_numbers_to_our_home.sql >/dev/null
echo "== after the migration"
out=$($P $fx -f $here/test.sql | grep -E "PASS|FAIL|passed")
echo $out
[[ $out != *FAIL* ]]
