#!/bin/zsh
# The casino's own SQL tests (tools/casino/sql/*.test.sql) on the PRODUCTION schema plus the league migrations, on
# the local scratch stack test_isolation.sh uses (never production). Each test file gets its own fresh database
# cloned from a template that holds the production schema WITHOUT the league migrations:
#
#   tools/leagues/test_casino_sql.sh [test-name]        LEAGUES=0 runs the same files without the migrations
#
# One-time template (the stack's own postgres db can't be a template: pg_cron and pg_net stay connected to it):
#   pg_dump -s <scratch postgres db> --exclude-extension=pg_cron --exclude-extension=pg_net \
#     -N cron -N net -N storage -N realtime -N _realtime -N supabase_functions -N graphql -N graphql_public \
#     -N vault -N pgsodium -N pgsodium_masks -N supabase_migrations -f /tmp/clone.sql
#   psql postgresql://supabase_admin:postgres@127.0.0.1:58432/template1 -c 'create database ml_tmpl2'
#   psql postgresql://supabase_admin:postgres@127.0.0.1:58432/ml_tmpl2 -f /tmp/clone.sql   (vault errors are fine)
# (Replaying a dump hands EXECUTE on every function to anon/authenticated through the stack's default privileges;
#  first re-apply the dump's own GRANT/REVOKE lines on the scratch db, see docs/multi-league.md, or the "client
#  can't call X" checks fail for reasons that have nothing to do with leagues.)
#
# Fixture: tools/leagues/casino_fixture.sql (mirror.sql's cast, explicit columns). Two mechanical rewrites of a
# test's own SQL, nothing else: with the migrations its "on conflict (user_id)" upsert (wallets, vip) names the new
# (league_id, user_id) key, as the migration does for functions; lord's dblink login uses the server's
# own address and the local password (postgres is not a superuser on a Supabase stack, so dblink must use one).
# access/bj_off insert positionally into mirror.sql's table shapes and fail the same way with LEAGUES=0.
set -e
here=${0:A:h}; root=${here:h:h}
host=postgresql://postgres:postgres@127.0.0.1:${PGPORT_SCRATCH:-58432}
admin=postgresql://supabase_admin:postgres@127.0.0.1:${PGPORT_SCRATCH:-58432}
tmpl=${TEMPLATE:-ml_tmpl2}
fail=0
for t in $root/tools/casino/sql/${1:-*}.test.sql; do
  db=casino_${t:t:r:r}_$RANDOM
  psql $admin/template1 -X -q -c "create database $db template $tmpl owner postgres" >/dev/null
  sql=$(mktemp /tmp/ml-casino.XXXXXX)
  {
    if [[ ${LEAGUES:-1} == 1 ]]; then
      for m in $root/supabase/migrations/2026121300*_leagues*.sql; do echo "\\i $m"; done
    fi
    echo "\\i $here/casino_fixture.sql"
    sed -E "s/user=postgres'/user=postgres password=postgres'/; s/split_part\(current_setting\('unix_socket_directories'\), ',', 1\)/host(inet_server_addr())/" $t |
      if [[ ${LEAGUES:-1} == 1 ]]; then sed -E 's/on conflict \(user_id\)/on conflict (league_id, user_id)/'; else cat; fi
  } > $sql
  if out=$(psql $host/$db -X -q -tA -v ON_ERROR_STOP=1 -f $sql 2>&1); then echo "PASS ${t:t}"
  else echo "FAIL ${t:t}"; print -r -- "$out" | grep -E "ERROR|FAIL" | head -5; fail=1; fi
  rm -f $sql
done
exit $fail
