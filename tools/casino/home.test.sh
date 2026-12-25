#!/bin/bash
# tools/casino/home.sh on two throwaway local databases: move out, play, move back, and a move that fails half way.
set -euo pipefail
export LC_ALL=en_US.UTF-8; here=$(cd "$(dirname "$0")" && pwd); mig=$here/../../supabase/migrations; PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH
d=$(mktemp -d /tmp/casino-home.XXXXXX); port=$((56400 + RANDOM % 500)); initdb -D "$d/pg" -U postgres --auth=trust -E UTF8 > /dev/null
pg_ctl -D "$d/pg" -o "-p $port -k $d -c listen_addresses=''" -l "$d/log" -w start > /dev/null; trap 'pg_ctl -D "$d/pg" stop -m immediate > /dev/null; rm -rf "$d"' EXIT
P() { local b=$1; shift; psql -h "$d" -p $port -U postgres -d "$b" -v ON_ERROR_STOP=1 -X -q -At "$@"; }
createdb -h "$d" -p $port -U postgres fb; P fb -f "$here/mirror.sql" > /dev/null 2>&1
for m in "$mig"/*_picky_loser_casino.sql "$mig"/*_casino_*.sql; do P fb -f "$m" > /dev/null 2>&1; done
createdb -h "$d" -p $port -U postgres -T fb own; P own -c "update casino_home set part = 'casino'; select casino_home_set(false)" > /dev/null
export FB_PG="postgres://postgres@/fb?host=$d&port=$port" OWN_PG="postgres://postgres@/own?host=$d&port=$port" SETTLE=0
U=00000000-0000-0000-0000-0000000000b1
P fb -c "insert into auth.users (id) values ('$U'); insert into teams (team_id, team_name, user_id) values (901, 'zz', '$U'); insert into casino_wallets (user_id, balance) values ('$U', 10000)" -c "select casino_apply('$U', 'slots', -250, '{\"a\": 0.1}')" > /dev/null
is() { [[ "$2" == "$3" ]] && echo "ok   $1" || { echo "FAIL $1: got '$2', want '$3'"; exit 1; }; }
"$here/home.sh" own > "$d/1"; is "moved out" "$(P fb -c 'select here from casino_home') $(P own -c 'select here from casino_home')" "f t"
is "balance came along" "$(P own -c "select balance from casino_wallets")" 9750
P own -c "select casino_apply('$U', 'slots', 1000, null)" > /dev/null; is "ledger goes on with the next number" "$(P own -c 'select count(*), count(distinct id) from casino_ledger')" "$(P own -c 'select count(*), count(*) from casino_ledger')"
P fb -c "select casino_apply('$U', 'slots', 5, null)" > /dev/null 2>&1 && { echo "FAIL a chip moved on the side it left"; exit 1; }; echo "ok   the side it left can't change a chip"
"$here/home.sh" own > "$d/2" 2>&1 && { echo "FAIL moved twice"; exit 1; }; echo "ok   moving twice is refused"
"$here/home.sh" football > "$d/3"; is "moved back with what happened there" "$(P fb -c 'select balance from casino_wallets')" 10750
P fb -c "select casino_apply('$U', 'slots', -50, null)" > /dev/null
P own -c "alter table casino_ledger add constraint no check (delta <> -50) not valid"
"$here/home.sh" own > "$d/4" 2>&1 && { echo "FAIL a broken copy was accepted"; exit 1; }
is "a copy that breaks: it opens where it was" "$(P fb -c 'select here from casino_home') $(P own -c 'select here from casino_home')" "t f"
P fb -c "select casino_apply('$U', 'slots', 7, null)" > /dev/null; is "and plays on" "$(P fb -c 'select balance from casino_wallets')" 10707
cat "$d/1" "$d/3"
