#!/bin/zsh
# Multi-league proof against a LOCAL Postgres (never production): tools/leagues/isolation.sql seeds a made-up
# league 1, applies supabase/migrations/*_leagues*.sql, proves league 1 reads the same before and after, then adds
# two made-up private leagues and proves they can't see each other (picks, seeds, casino wallets, the Lord ...),
# then runs turn_on.sql and proves a members-only league 1. One transaction, rolled back.
#
#   tools/leagues/test_isolation.sh [db-url]
#
# The database must have the production schema WITHOUT the league migrations. One way, all read-only on prod:
#   supabase db dump --linked -s public,picky -f /tmp/prod_schema.sql        (schema only, no rows)
#   a scratch `supabase init` dir on spare ports, its migrations/ = that dump (prefixed with
#   "create schema if not exists picky; create extension if not exists http with schema extensions;
#    create extension if not exists pg_cron;"), then `supabase start` / `supabase db reset --local`.
# docs/multi-league.md has the exact steps.
set -e
here=${0:A:h}
db=${1:-postgresql://postgres:postgres@127.0.0.1:58432/postgres}
out=$(psql "$db" -X -q -v ON_ERROR_STOP=1 -v migdir=${here:h:h}/supabase/migrations -v here=$here -f $here/isolation.sql 2>&1) || {
  print -r -- "$out" | grep -E "ISOLATION FAIL|ERROR|ok:" | tail -40
  echo "FAILED"; exit 1; }
print -r -- "$out" | grep -cE "NOTICE:  ok:|^ok:" | xargs -I{} echo "{} checks passed"
print -r -- "$out" | grep -q "ALL ISOLATION CHECKS PASSED" && echo "ALL ISOLATION CHECKS PASSED"
