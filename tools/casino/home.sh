#!/bin/bash
# Where the casino lives: football's database, or its own (docs/casino.md, "Its own database").
#   tools/casino/home.sh status      both sides, the link between them
#   tools/casino/home.sh check       do both databases have the same casino rows?
#   tools/casino/home.sh own         move it to its own database.  Under a minute: nobody can bet meanwhile, hands in play go along.
#   tools/casino/home.sh football    move it back, the same way.
# Every move: stop the side it's on, save every row (cfb-pickem-private/casino-moves/<time>/), copy, compare row by row, and only
# then open the other side. Anything that doesn't match: the side it was on opens again. Nothing is ever deleted on either side.
set -Eeuo pipefail
FB=vopdioszofwdkwnujtiq; OWN=nnbnhtixkjrhwruhnpck; HOMEFILE=~/cfb-pickem-private/casino_home.json
kc() { security find-generic-password -s "$1" -w; }
root=$(cd "$(dirname "$0")/../.." && pwd); PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH; export PGCONNECT_TIMEOUT=10
login() { # a short-lived login for one project: host, user, password
  (cd "$root" && SUPABASE_ACCESS_TOKEN=$(kc CFB_PICKEM__SUPABASE_ACCESS_TOKEN) supabase db dump "--remote=$1" --dry-run 2> /dev/null < /dev/null) |
    sed -nE 's/^export PG(HOST|USER|PASSWORD)="(.*)"$/\2/p' | tr '\n' ' '; }
# FB_PG / OWN_PG=postgres://... run it on two other databases (tools/casino/home.test.sh)
[[ -n ${FB_PG:-} ]] || { FB_LOGIN=$(login $FB); OWN_LOGIN=$(login $OWN); }
db() { # db football|own <psql args>
  local side=$1 url h u p; shift
  if [[ -n ${FB_PG:-} ]]; then [[ $side == football ]] && url=$FB_PG || url=$OWN_PG; psql "$url" -X -q -v ON_ERROR_STOP=1 "$@"; return; fi
  [[ $side == football ]] && read -r h u p <<< "$FB_LOGIN" || true; [[ $side == own ]] && read -r h u p <<< "$OWN_LOGIN" || true
  PGHOST=$h PGUSER=$u PGPASSWORD=$p PGDATABASE=postgres PGPORT=5432 psql -X -q -v ON_ERROR_STOP=1 -c 'set role postgres' "$@"; }

# the casino's rows: every casino_* table but the switch itself, football's copy of the balances, and the bowl situation (football writes it)
CASINO="from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'casino\\_%'
  and c.relname not in ('casino_home', 'casino_mirror_state', 'casino_balances', 'casino_bowl_now') order by c.relname"
ATT="from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''"
INKEY="a.attnum in (select unnest(i.indkey) from pg_index i where i.indrelid = c.oid and i.indisprimary)"
COLS="(select string_agg(quote_ident(a.attname), ', ' order by a.attnum) $ATT)"
KEY="(select string_agg(quote_ident(a.attname), ', ' order by a.attnum) $ATT and $INKEY)"
SET="(select string_agg(format('%1\$I = excluded.%1\$I', a.attname), ', ' order by a.attnum) $ATT and not $INKEY and a.attidentity <> 'a')"
CODE="select p.oid::regprocedure || ' ' || md5(p.prosrc) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'casino\\_%' order by 1"
bucks() { db "$1" -At -c "select count(*) || ' wallets, ' || coalesce(sum(balance), 0) || ' Picky Bucks' from public.casino_wallets"; }
set_home() { db "$1" -At -c "select public.casino_home_set($2)"; }
marks() { # one line per row: table and checksum, sorted, so comm can compare two sides
  { echo "set timezone = 'UTC';"; db "$1" -At -c "select format('select %L, md5(x::text) from public.%I x;', c.relname, c.relname) $CASINO"; } > "$2.sql"
  db "$1" -At -f "$2.sql" | LC_ALL=C sort > "$2"; }

move() { # move <from> <to>
  local from=$1 to=$2 at t0 gone extra
  at=~/cfb-pickem-private/casino-moves/$(date +%Y%m%d-%H%M%S)-to-$to; [[ -z ${FB_PG:-} ]] || at=$(mktemp -d /tmp/casino-move.XXXXXX)
  [[ $(db "$from" -At -c "select here from public.casino_home") == t && $(db "$to" -At -c "select here from public.casino_home") == f ]] ||
    { echo "the casino isn't on $from, or $to thinks it has it too: see status"; exit 1; }
  umask 077; mkdir -p "$at/rows"
  db "$from" -At -c "select c.relname || ': ' || $COLS || ' key ' || $KEY $CASINO" > "$at/tables.txt"; db "$from" -At -c "$CODE" > "$at/code.txt"
  db "$to" -At -c "select c.relname || ': ' || $COLS || ' key ' || $KEY $CASINO" > "$at/tables-to.txt"; db "$to" -At -c "$CODE" > "$at/code-to.txt"
  diff "$at/tables.txt" "$at/tables-to.txt" || { echo "the two sides don't have the same casino tables: apply the missing migration first"; exit 1; }
  diff "$at/code.txt" "$at/code-to.txt" || { echo "the two sides don't have the same casino functions: apply the missing migration first"; exit 1; }
  # both scripts are written before anything stops
  { echo "begin isolation level repeatable read; set local timezone = 'UTC';"
    db "$from" -At -c "select format('\\copy (select %s from public.%I) to ''$at/rows/%s''', $COLS, c.relname, c.relname) $CASINO"
    echo '\t on'; echo '\pset format unaligned'; echo "\\o $at/numbering.sql"
    echo "select format('select setval(%L, %s, %L);', 'public.' || s.relname, greatest(coalesce(pg_sequence_last_value(s.oid), 1), 1), pg_sequence_last_value(s.oid) is not null) from pg_class s where s.relkind = 'S' and s.relnamespace = 'public'::regnamespace and s.relname like 'casino\\_%';"
    echo "\\o $at/logins.sql"; echo "select format('insert into auth.users (id) values (%L) on conflict do nothing;', user_id) from public.casino_wallets;"
    echo '\o'; echo 'commit;'; } > "$at/out.sql"
  { echo "\\i $at/logins.sql"; echo "begin; set local session_replication_role = replica; set local timezone = 'UTC';"
    db "$to" -At -c "select format(E'create temp table incoming on commit drop as select %2\$s from public.%1\$I limit 0;\\n\\\\copy incoming from ''$at/rows/%1\$s''\\ninsert into public.%1\$I (%2\$s) overriding system value select %2\$s from incoming order by %3\$s on conflict (%3\$s) %4\$s;\\nalter table incoming rename to %5\$I;', c.relname, $COLS, $KEY, coalesce('do update set ' || $SET, 'do nothing'), 'in_' || c.oid) $CASINO"
    echo "\\i $at/numbering.sql"; echo 'commit;'; } > "$at/in.sql"

  t0=$SECONDS; echo "stopping $from: $(set_home "$from" false)"
  trap 'trap - ERR; echo "NOT MOVED: opening '"$from"' again: $(set_home '"$from"' true)"; exit 1' ERR
  sleep "${SETTLE:-9}"   # a call that got in just before runs out (8 s at most)
  db "$from" -f "$at/out.sql" > /dev/null
  db "$to" -f "$at/in.sql" > /dev/null
  marks "$from" "$at/from.txt"
  marks "$to" "$at/to.txt"
  gone=$(LC_ALL=C comm -23 "$at/from.txt" "$at/to.txt" | wc -l); extra=$(LC_ALL=C comm -13 "$at/from.txt" "$at/to.txt" | wc -l)
  if [[ ! -s $at/from.txt || $gone -ne 0 ]]; then echo "the copy doesn't match: $gone rows missing"; false; fi
  trap - ERR
  echo "every row is there: $(wc -l < "$at/from.txt" | tr -d ' ') rows in $(wc -l < "$at/tables.txt" | tr -d ' ') tables; $from $(bucks "$from"); $to $(bucks "$to"); older rows only on $to, left alone: $((extra))"
  echo "opening $to: $(set_home "$to" true) (stopped for $((SECONDS - t0)) s)"
  if [[ -z ${FB_PG:-} ]]; then
    if [[ $to == own ]]; then
      jq -n --arg r $OWN --arg a "$(kc CFB_PICKEM__CASINO_ANON_KEY)" '{url: ("https://" + $r + ".supabase.co"), ref: $r, key: "CFB_PICKEM__CASINO_SERVICE_KEY", anon: $a}' > "$HOMEFILE.new"
      mv "$HOMEFILE.new" "$HOMEFILE"
    elif [[ -e $HOMEFILE ]]; then mv "$HOMEFILE" "$at/casino_home.json"; fi
    for l in com.pickem.sports-live com.pickem.markets; do launchctl kickstart -k "gui/$UID/$l" 2> /dev/null || true; done   # they read the address once
  fi
  echo "saved in $at"
}
case "${1:-status}" in
  status) for s in football own; do echo "== $s: $(bucks $s)"
      db $s -At -c "select 'casino here: ' || here || coalesce(', since ' || (moved_at at time zone 'America/Chicago')::text, '') || '; last message to the other side: ' || casino_link_last() || coalesce(' ' || (sent_at at time zone 'America/Chicago')::text, '') from public.casino_home"; done
    echo "programs on this Mac: $(jq -r .ref "$HOMEFILE" 2> /dev/null || echo football)" ;;
  check) d=$(mktemp -d); marks football "$d/football"; marks own "$d/own"; echo "football $(bucks football); own $(bucks own); tables with different rows:"
    LC_ALL=C comm -3 "$d/football" "$d/own" | tr -d '\t' | cut -d'|' -f1 | sort | uniq -c ;;
  own) move football own ;;
  football) move own football ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
