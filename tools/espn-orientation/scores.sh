#!/bin/zsh
# ESPN home/away orientation for SCORES (apply_espn_scoreboard,
# supabase/migrations/20261205040000_orient_espn_scores_to_our_home.sql)
# on a throwaway local Postgres. Never touches production or ESPN.
#   brew install postgresql@17   (once)
#   tools/espn-orientation/scores.sh
# Loads the current apply_espn_scoreboard (from 20261030230000) and runs
# scores_test.sql (the swapped checks are expected to FAIL there), applies the
# new migration, and runs it again (everything must pass).
set -e
export LC_ALL=${LC_ALL:-en_US.UTF-8}
here=${0:A:h}; root=${here:h:h}; mig=$root/supabase/migrations
PGBIN=${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}
data=$(mktemp -d /tmp/espn-scores-pg.XXXXXX)
$PGBIN/initdb -D $data -U postgres --auth=trust -E UTF8 >/dev/null
$PGBIN/pg_ctl -D $data -o "-p 54337 -k $data -c listen_addresses=''" -l $data/log start >/dev/null
trap "$PGBIN/pg_ctl -D $data stop -m fast >/dev/null; rm -rf $data" EXIT
sleep 1
P=($PGBIN/psql -h $data -p 54337 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -tA)
$P -f $here/setup.sql >/dev/null
$P -f $here/scores_setup.sql >/dev/null
$P -f $mig/20260822010000_line_locks_tuesday.sql >/dev/null
$P -f $mig/20260825170000_sync_espn_fpi.sql >/dev/null
$P -f $mig/20261202190000_orient_espn_numbers_to_our_home.sql >/dev/null
# the live apply_espn_scoreboard + espn_clean_clock, lifted out of their migration
/usr/bin/python3 -I - $mig/20261030230000_ten_second_scores.sql > $data/old_apply.sql <<'PY'
import sys
s = open(sys.argv[1]).read()
for start, end in (('create or replace function public.espn_clean_clock', '$$;'),
                   ('create or replace function public.apply_espn_scoreboard', '$function$;')):
    a = s.index(start); b = s.index(end, a) + len(end); print(s[a:b] + '\n')
PY
$P -f $data/old_apply.sql >/dev/null
fx=(-v swapped="$(cat $here/ucla_indiana_scores_final_swapped.json)"
    -v agrees="$(cat $here/ucla_indiana_scores_final_agrees.json)"
    -v live_ids="$(cat $here/ucla_indiana_scores_live_swapped_ids_only.json)")
echo "== before the migration (the swapped checks should fail)"
$P $fx -f $here/scores_test.sql | grep -E "PASS|FAIL|passed"
$P -f $mig/20261205040000_orient_espn_scores_to_our_home.sql >/dev/null
echo "== after the migration"
out=$($P $fx -f $here/scores_test.sql | grep -E "PASS|FAIL|passed")
echo $out
echo "== every changed row tells the open pages, and a broken broadcast never costs a score"
$P -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if; if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if; end \$\$" >/dev/null
$P -f $mig/20261225130000_all_games_tells_pages.sql >/dev/null
tell=$($P $fx -f $here/tell_test.sql | grep -E "PASS|FAIL")
echo $tell
[[ $out$tell != *FAIL* && $tell == *PASS* ]]
