#!/bin/zsh
# Rollback proof against a LOCAL Postgres (never production): applies the six league migrations, runs
# tools/leagues/rollback.sql, and checks everything that existed before is back exactly. One transaction, rolled back.
#   tools/leagues/test_rollback.sh [db-url]      (same database setup as test_isolation.sh)
set -e
here=${0:A:h}
db=${1:-postgresql://postgres:postgres@127.0.0.1:58432/postgres}
out=$(psql "$db" -X -q -v ON_ERROR_STOP=1 -v migdir=${here:h:h}/supabase/migrations -v here=$here -f $here/rollback_check.sql 2>&1) || {
  print -r -- "$out" | grep -E "ROLLBACK FAIL|ERROR|ok:" | tail -20; echo "FAILED"; exit 1; }
print -r -- "$out" | grep -E "ok:" | sed 's/.*NOTICE:  //'
print -r -- "$out" | grep -q "ALL ROLLBACK CHECKS PASSED" && echo "ALL ROLLBACK CHECKS PASSED"
